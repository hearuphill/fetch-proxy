import http from "node:http";
import https from "node:https";
import process, { argv } from "node:process";
import { URL, format, parse, fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { Buffer, constants as bufferConstants } from "node:buffer";

if (import.meta.url.startsWith("file:")) {
    const modulePath = fileURLToPath(import.meta.url);
    if (argv[1] === modulePath) main();
}
// if output is CommonJS, comment above code and uncomment below
// if (require.main === module) main();

function main() {
    const port = process.env.PORT || 3000;
    const server = http.createServer(middleware);
    return server.listen(port, () => console.log(`Server listen at http://localhost:${port}`));
}

const DISABLE_CORS = false;
const X_MOD_REQ = "x-modreq-";
const X_MOD_RES = "x-modres-";
const X_MOD_LOCATION = "x-mod-location";

export type Middleware = http.RequestListener<
    typeof http.IncomingMessage,
    typeof http.ServerResponse
>;
type Req = Parameters<Middleware>[0];
type Res = Parameters<Middleware>[1];

const canParseURL =
    Reflect.get(URL, "canParse") ||
    ((input: string, base?: string) => {
        try {
            new URL(input, base);
            return true;
        } catch {
            return false;
        }
    });

export async function middleware(req: Req, res: Res): Promise<void> {
    if (req.method === "OPTIONS") {
        // do not forward OPTIONS request
        setCORSHeadersForOPTIONS(req, res);
        res.end();
        return;
    }

    if (!req.url || req.url === "/") {
        res.end(`Usage:
const response = await fetch("https://${req.headers.host}/https://example.net/api");
const json = await response.json();`);
        return;
    }
    if (req.url === "/favicon.ico") {
        res.end();
        return;
    }
    if (req.url.startsWith("/speed/")) {
        const params = req.url.slice(7).toLowerCase();
        const size = Number.parseInt(params);
        if (!isNaN(size)) {
            const unit = params.slice(-2);
            switch (unit) {
                case "kb":
                    writeSpeedTestResponse(size * 1024, req, res);
                    break;
                case "mb":
                    writeSpeedTestResponse(size * 1024 * 1024, req, res);
                    break;
                case "gb":
                    writeSpeedTestResponse(size * 1024 * 1024 * 1024, req, res);
                    break;
                case "tb":
                    writeSpeedTestResponse(size * 1024 * 1024 * 1024 * 1024, req, res);
                    break;
                default:
                    writeSpeedTestResponse(size, req, res);
            }
            return;
        }
    }

    try {
        const url = safeURL(req.url.slice(1));
        const method = req.method || "GET";
        const headers: http.IncomingHttpHeaders = { ...req.headers };
        for (const k of [
            "host",
            "proxy-connection",
            "keep-alive",
            "te",
            "transfer-encoding",
            "upgrade",
        ]) {
            delete headers[k];
        }
        if (!headers.referer) headers.referer = url.origin;

        const modResHeaders: http.IncomingHttpHeaders = {};
        for (const [key, value] of Object.entries(headers)) {
            if (key.startsWith(X_MOD_REQ)) {
                // x-modreq-* applied
                headers[key.slice(X_MOD_RES.length).toLowerCase()] = value;
                delete headers[key];
            } else if (key.startsWith(X_MOD_RES)) {
                modResHeaders[key.slice(X_MOD_RES.length).toLowerCase()] = value;
                delete headers[key];
            }
        }

        // now send the request
        const clientRequest = request({
            ...parse(url.toString()),
            headers,
            method,
        });

        req.pipe(clientRequest);

        const resp = await new Promise<http.IncomingMessage>((resolve, reject) => {
            clientRequest.on("response", resolve);
            clientRequest.on("error", reject);
        });

        resp.pipe(res);

        // forward statusCode
        res.statusCode = resp.statusCode!;

        // forward headers
        const respHeaders = removeRestrictionHeaders({ ...resp.headers });
        setCORSHeadersForNotOPTIONS(req, respHeaders);
        // x-modres-* applied
        for (const [key, value] of Object.entries(modResHeaders)) {
            respHeaders[key] = value;
        }
        for (const [key, value] of Object.entries(respHeaders)) {
            res.setHeader(key, value!);
        }
        try {
            // for bun
            res.addTrailers(resp.trailers);
        } catch {}

        if (
            headers[X_MOD_LOCATION] !== "false" &&
            resp.statusCode &&
            resp.statusCode >= 300 &&
            resp.statusCode < 400 &&
            typeof respHeaders["location"] === "string"
        ) {
            const location = respHeaders["location"];
            // forward the 'Location' header
            if (canParseURL(location)) {
                // absolute
                res.setHeader("location", url.origin + "/" + location);
            } else {
                // relative
                res.setHeader("location", url.origin + "/" + new URL(location, url));
            }
        }
    } catch (e) {
        // do not break the server when fetch error
        handleError(res, e);
    }
}

function handleError(response: Res, e: unknown) {
    console.error(e);
    response.statusCode = 599;
    response.setHeader("content-type", "application/json");
    const msg = String(e);
    const info = JSON.stringify({ status: 599, statusText: "Failed to fetch", error: msg });
    response.setHeader("x-proxy-error", msg);
    response.end(info);
}

function setCORSHeadersForOPTIONS(req: Req, res: Res) {
    if (DISABLE_CORS) return;
    if (!req.headers.origin) return;
    res.setHeader(
        "access-control-allow-origin",
        req.headers.origin !== "null" ? req.headers.origin : "*"
    );
    res.setHeader("access-control-allow-credentials", "true");
    res.setHeader(
        "access-control-allow-headers",
        req.headers["access-control-request-headers"] || "*"
    );
    res.setHeader(
        "access-control-allow-methods",
        req.headers["access-control-request-method"] || "*"
    );
    res.setHeader("access-control-max-age", "7200");
    res.flushHeaders();
}

function setCORSHeadersForNotOPTIONS(req: Req, headers: http.IncomingHttpHeaders) {
    if (DISABLE_CORS) return;
    if (!req.headers.origin) return;
    headers["access-control-allow-origin"] =
        req.headers.origin !== "null" ? req.headers.origin : "*";
    headers["access-control-allow-credentials"] = "true";
    headers["access-control-expose-headers"] = "*";
    return headers;
}

function removeRestrictionHeaders(headers: http.IncomingHttpHeaders) {
    for (const k of [
        "strict-transport-security",
        "content-security-policy",
        "content-security-policy-report-only",
        "cross-origin-resource-policy",
        "cross-origin-embedder-policy",
        "permissions-policy",
        "x-frame-options",
    ])
        delete headers[k];
    return headers;
}

export type HTTPRequestOptions = string | http.RequestOptions | URL;
export function request(
    options: HTTPRequestOptions,
    callback?: (res: http.IncomingMessage) => void
): http.ClientRequest {
    const url = parse(format(options), false, true);
    const module = url.protocol === "https:" ? https : http;
    return module.request(options, callback);
}

function safeURL(u: string): URL {
    if (u.startsWith("http/")) {
        u = "http://" + u.slice(5);
    } else if (u.startsWith("https/")) {
        u = "https://" + u.slice(6);
    }

    try {
        return new URL(u);
    } catch {
        return new URL(`https://${u}`);
    }
}

function createRandomByteStream(size: number, chunkSize = 4096): Readable {
    chunkSize = Math.min(chunkSize, size, bufferConstants.MAX_LENGTH);
    let chunks = Math.ceil(size / chunkSize);
    const stream = new Readable({
        read() {
            if (chunks > 0) {
                const chunk = Buffer.allocUnsafe(chunkSize);
                this.push(chunk);
                size -= chunk.length;
                chunks--;
            } else {
                this.push(null);
            }
        },
    });
    return stream;
}

function writeSpeedTestResponse(size: number, req: Req, res: Res) {
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="speedtest.bin"`);
    // check range request
    if (req.headers.range) {
        const range = req.headers.range.replace(/bytes=/, "").split("-");
        const start = parseInt(range[0], 10);
        const end = size - 1;
        res.writeHead(206, {
            "content-range": `bytes ${start}-${end}/${size}`,
            "accept-ranges": "bytes",
            "content-length": size,
        });
        createRandomByteStream(size).pipe(res);
    } else {
        res.writeHead(200, {
            "content-length": size,
            "accept-ranges": "bytes",
        });
        createRandomByteStream(size).pipe(res);
    }
}
