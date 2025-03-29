function extractURL(u) {
    const { pathname, search } = new URL(u);
    let url = (pathname + search).slice(1);

    // http/domain.com, https/domain.com
    if (url.startsWith("http/")) {
        url = "http://" + url.slice(5);
    } else if (u.startsWith("https/")) {
        url = "https://" + url.slice(6);
    }

    try {
        return new URL(url);
    } catch {
        return new URL(`https://${url}`);
    }
}

// https://appwrite.io/docs/products/functions/development#request
export default async ({ req, res, log, error }) => {
    const acHeaders = {
        "access-control-allow-origin": req.headers.origin || "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "*",
    };
    if (req.path === "/")
        return res.send(
            `Usage:
const response = await fetch("${new URL(req.url).origin}/https://example.net/api");
const json = await response.json();`,
            200,
            acHeaders
        );
    if (req.path === "/favicon.ico") return res.empty();

    const url = extractURL(req.url);

    const headers = Object.fromEntries(
        Object.entries(req.headers).filter(([k, v]) => !k.startsWith("x-appwrite-"))
    );
    delete headers.host;
    delete headers.connection;
    delete headers["accept-encoding"];
    if (!headers.referer) headers.referer = url.origin;

    const modResHeaders = {};
    const X_MOD_REQ = "x-modreq-";
    const X_MOD_RES = "x-modres-";
    for (const [key, value] of Object.entries(headers)) {
        if (key.startsWith(X_MOD_REQ)) {
            headers[key.slice(X_MOD_RES.length).toLowerCase()] = value;
            delete headers[key];
        } else if (key.startsWith(X_MOD_RES)) {
            modResHeaders[key.slice(X_MOD_RES.length).toLowerCase()] = value;
            delete headers[key];
        }
    }

    try {
        const resp = await fetch(url, {
            method: req.method,
            headers,
            body: req.method === "HEAD" || req.method === "GET" ? null : req.bodyRaw,
        });

        const respHeaders = new Headers(resp.headers);
        respHeaders.delete("connection");
        respHeaders.delete("content-encoding");
        respHeaders.delete("transfer-encoding");
        for (const [key, value] of Object.entries(modResHeaders)) {
            respHeaders.set(key, value);
        }

        return res.send(Buffer.from(await resp.arrayBuffer()), resp.status, {
            ...Object.fromEntries(respHeaders.entries()),
            ...acHeaders,
        });
    } catch (e) {
        error(e);
        const msg = String(e);
        return res.json({ status: 599, statusText: "Failed to fetch", error: msg }, 599, {
            ...acHeaders,
            "x-proxy-error": msg,
        });
    }
};
