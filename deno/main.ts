Deno.serve(serveHandler);

function forbidURL(url: URL, request: Request, info: Deno.ServeHandlerInfo): boolean {
    if (url.host.includes("tv") && url.pathname.endsWith("manifest.mpd")) {
        console.log(info.remoteAddr);
        return true;
    }

    return false;
}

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

function extractURL(u: string): URL {
    const { pathname, search } = new URL(u);
    const url = (pathname + search).slice(1);
    if (URL.canParse(url)) return new URL(url);
    else return new URL(`https://${url}`);
}

const X_MOD_REQ = "x-modreq-";
const X_MOD_RES = "x-modres-";
const X_MOD_LOCATION = "x-mod-location";

async function serveHandler(request: Request, info: Deno.ServeHandlerInfo) {
    const requestURL = new URL(request.url);
    console.log(
        `[${formatDate()}] ${request.method} ${requestURL.pathname + requestURL.search}\n${JSON.stringify(
            Object.fromEntries(request.headers.entries()),
            null,
            4
        )}`
    );

    const usage = `Usage:
const response = await fetch("${requestURL.origin}/https://example.net/api");
const json = await response.json();

This is NOT a public service, stealing or abusing will NOT be allowed.
Please contact me by email if you are in demand: admin@488848.xyz`;

    if (requestURL.host.endsWith(".deno.dev")) {
        return new Response(null, {
            status: 302,
            headers: {
                "access-control-allow-origin": "*",
                "access-control-allow-headers": "*",
                location: "https://cors.streammaximum.com" + requestURL.pathname + requestURL.search,
            },
        });
    }
    if (requestURL.pathname === "/") {
        return new Response(usage);
    }
    if (requestURL.pathname === "/favicon.ico") {
        return new Response(null);
    }

    const url = extractURL(request.url); // url to request
    if (forbidURL(url, request, info)) return new Response(usage);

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

    // requset for response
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

    // remove csp & cors headers
    [
        "content-security-policy",
        "content-security-policy-report-only",
        "cross-origin-resource-policy",
        "cross-origin-embedder-policy",
        "permissions-policy",
        "access-control-allow-origin",
        "access-control-allow-method",
        "access-control-allow-headers",
        "access-control-allow-credentials",
        "access-control-max-age",
        "timing-allow-origin",
    ].forEach(responseHeaders.delete.bind(responseHeaders));

    // add cors headers
    const origin = request.headers.get("origin") || "*";
    responseHeaders.set("access-control-allow-origin", origin);
    responseHeaders.set("access-control-allow-method", "*");
    responseHeaders.set("access-control-allow-headers", "*");
    responseHeaders.set("access-control-allow-credentials", "true");
    responseHeaders.set("access-control-expose-headers", "*");
    responseHeaders.set("access-control-max-age", "7200");
    responseHeaders.set("timing-allow-origin", origin);

    return new Response(response.body, {
        status: response.status,
        headers: responseHeaders,
    });
}
