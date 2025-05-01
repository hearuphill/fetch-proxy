Deno.serve(serveHandler);

function isURLForbidden(url: URL, request: Request, info: Deno.ServeHandlerInfo): boolean {
    if (url.host.includes("tv") && url.pathname.endsWith("manifest.mpd")) {
        console.log(info.remoteAddr);
        return true;
    }
    return false;
}

function log(request: Request, url: URL) {
    function formatDate(date?: number | Intl.Formattable | undefined) {
        return new Intl.DateTimeFormat("zh-CN", {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "numeric",
            minute: "numeric",
            second: "numeric",
            timeZone: "Asia/Shanghai",
        }).format(date);
    }
    console.log(
        `[${formatDate()}] ${request.method} ${url.pathname + url.search}\n${JSON.stringify(
            Object.fromEntries(request.headers.entries()),
            null,
            4
        )}`
    );
}

function extractURL(u: string): URL {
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

const X_MOD_REQ = "x-modreq-";
const X_MOD_RES = "x-modres-";
const X_MOD_LOCATION = "x-mod-location";
/**
 * by default, it rewrite the location and do not follow,
 * if X_MOD_LOCATION is "follow", it follows;
 * if X_MOD_LOCATION is "false", it does not rewrite
 */

async function serveHandler(request: Request, info: Deno.ServeHandlerInfo) {
    const requestURL = new URL(request.url);
    log(request, requestURL);
    // do not forward OPTIONS request
    if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers: setCORSHeaders(new Headers(), request) });

    const usage = `Usage:
const response = await fetch("${requestURL.origin}/https://example.net/api");
const json = await response.json();

This is NOT a public service, stealing or abusing will NOT be allowed.
Please contact me by email if you are in demand: fetch@naoh.eu.org`;

    if (requestURL.host.endsWith(".deno.dev")) {
        return fetch("https://fetch.cronitorstatus.com" + requestURL.pathname + requestURL.search);
        const headers = setCORSHeaders(new Headers(), request);
        headers.set("location", "https://cros.deno.dev" + requestURL.pathname + requestURL.search);
        return new Response(null, { status: 302, headers });
    }
    if (requestURL.pathname === "/") {
        return new Response(usage, { headers: setCORSHeaders(new Headers(), request) });
    }
    if (requestURL.pathname === "/favicon.ico") {
        return new Response(null, { headers: setCORSHeaders(new Headers(), request) });
    }

    const url = extractURL(request.url); // url to request
    if (isURLForbidden(url, request, info)) return new Response(usage);

    const requestHeaders = new Headers(request.headers);
    if (!requestHeaders.has("referer")) {
        // automatically set the 'referer' header
        requestHeaders.set("referer", url.origin);
    }

    // x-modreq-* x-modres-*
    const modResHeaders = new Headers();
    for (const [key, val] of Object.entries(Object.fromEntries(requestHeaders.entries()))) {
        if (key.startsWith(X_MOD_REQ)) {
            requestHeaders.set(key.slice(X_MOD_REQ.length), val);
            requestHeaders.delete(key);
        } else if (key.startsWith(X_MOD_RES)) {
            modResHeaders.set(key.slice(X_MOD_RES.length), val);
            requestHeaders.delete(key);
        }
    }

    // request for response
    let response: Response;
    try {
        response = await fetch(url, {
            method: request.method,
            headers: requestHeaders,
            body: request.body,
            redirect: request.headers.get(X_MOD_LOCATION) === "follow" ? "follow" : "manual",
        });
    } catch (e) {
        const msg = String(e);
        return Response.json(
            { status: 599, statusText: "Failed to fetch", error: msg },
            {
                status: 599,
                statusText: "Fail to fetch",
                headers: {
                    "x-proxy-error": msg,
                    "access-control-allow-origin": "*",
                    "access-control-allow-headers": "*",
                },
            }
        );
    }

    const responseHeaders = new Headers(response.headers);
    removeRestrictionHeaders(responseHeaders);
    setCORSHeaders(responseHeaders, request);
    modResHeaders.forEach((v, k) => responseHeaders.set(k, v)); // use the x-modres-*

    if (
        request.headers.get(X_MOD_LOCATION) !== "false" &&
        response.status >= 300 &&
        response.status < 400 &&
        responseHeaders.has("location")
    ) {
        const location = responseHeaders.get("location")!;
        // forward the 'Location' header
        if (URL.canParse(location)) {
            // absolute
            responseHeaders.set("location", requestURL.origin + "/" + location);
        } else {
            // relative
            responseHeaders.set("location", requestURL.origin + "/" + new URL(location, url));
        }
    }

    return new Response(response.body, {
        status: response.status,
        headers: responseHeaders,
    });
}

function setCORSHeaders(headers: Headers, req: Request): Headers {
    let origin = req.headers.get("origin");
    if (!origin) return headers;
    origin = origin === "null" ? "*" : origin;
    headers.set("timing-allow-origin", origin);

    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");

    if (req.method === "OPTIONS") {
        headers.set(
            "access-control-allow-methods",
            req.headers.get("access-control-request-methods") || "*"
        );
        headers.set(
            "access-control-allow-headers",
            req.headers.get("access-control-request-headers") || "*"
        );
    } else {
        headers.set("access-control-expose-headers", "*");
    }

    return headers;
}

function removeRestrictionHeaders(headers: Headers): Headers {
    for (const k of [
        "strict-transport-security",
        "content-security-policy",
        "content-security-policy-report-only",
        "cross-origin-resource-policy",
        "cross-origin-embedder-policy",
        "permissions-policy",
        "x-frame-options",
    ])
        headers.delete(k);

    return headers;
}
