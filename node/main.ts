import http from "node:http";
import https from "node:https";
import process from "node:process";
import { URL, format, parse } from "node:url";

const port = process.env.PORT || 3000;

const X_MOD_REQ = "x-modreq-";
const X_MOD_RES = "x-modres-";
const X_MOD_LOCATION = "x-mod-location";

const server = http.createServer(async (req, res) => {
    setAccessControl(res, req.headers["origin"] || "*");

    if (!req.url || req.url === "/") {
        return res.end(`Usage:
const response = await fetch("https://${req.headers.host}/https://example.net/api");
const json = await response.json();`);
    }
    if (req.url === "/favicon.ico") {
        return res.end();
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
                headers[key.slice(X_MOD_RES.length).toLowerCase()] = value;
                delete headers[key];
            } else if (key.startsWith(X_MOD_RES)) {
                modResHeaders[key.slice(X_MOD_RES.length).toLowerCase()] = value;
                delete headers[key];
            }
        }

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
        for (const [key, value] of Object.entries(resp.headers)) {
            res.setHeader(key, value!);
        }
        for (const [key, value] of Object.entries(modResHeaders)) {
            res.setHeader(key, value!);
        }
        res.addTrailers(resp.trailers);

        if (
            headers[X_MOD_LOCATION] !== "false" &&
            resp.statusCode &&
            resp.statusCode >= 300 &&
            resp.statusCode < 400 &&
            typeof resp.headers["location"] === "string"
        ) {
            const location = resp.headers["location"];
            // forward the 'Location' header
            if (isURL(location)) {
                // absolute
                res.setHeader("location", url.origin + "/" + location);
            } else {
                // relative
                res.setHeader("location", url.origin + "/" + new URL(location, url));
            }
        }

        // flush headers
        setAccessControl(res, req.headers["origin"] || "*");
        res.flushHeaders();
    } catch (e) {
        // do not break the server when fetch error
        handleError(res, e);
    }
});

server.listen(port, () => console.log(`Server listen at http://localhost:${port}`));

/**
 * Utils
 */

function handleError(response: http.ServerResponse, e: unknown) {
    response.statusCode = 599;
    response.setHeader("content-type", "application/json");
    const msg = String(e);
    const info = JSON.stringify({ status: 599, statusText: "Failed to fetch", error: msg });
    response.setHeader("x-proxy-error", msg);
    response.end(info);
}

function setAccessControl(response: http.ServerResponse, origin: string) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("access-control-allow-headers", "*");
    response.setHeader("access-control-allow-methods", "*");
}

type HTTPRequestOptions = string | http.RequestOptions | URL;
function request(
    options: HTTPRequestOptions,
    callback?: (res: http.IncomingMessage) => void
): http.ClientRequest {
    const url = parse(format(options), false, true);
    const module = url.protocol === "https:" ? https : http;
    return module.request(options, callback);
}

function safeURL(u: string): URL {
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
