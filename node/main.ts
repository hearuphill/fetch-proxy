import http from "node:http";
import https from "node:https";
import process from "node:process";
import { URL, format, parse } from "node:url";

const port = process.env.PORT || 3000;
const server = http.createServer(middleware);
server.listen(port, () => console.log(`Server listen at http://localhost:${port}`));

const X_MOD_REQ = "x-modreq-";
const X_MOD_RES = "x-modres-";
const X_MOD_LOCATION = "x-mod-location";

export type Middleware = http.RequestListener<
    typeof http.IncomingMessage,
    typeof http.ServerResponse
>;
type Req = Parameters<Middleware>[0];
type Res = Parameters<Middleware>[1];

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
            if (isURL(location)) {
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

function isURL(u: string) {
    try {
        new URL(u);
        return true;
    } catch {
        return false;
    }
}
