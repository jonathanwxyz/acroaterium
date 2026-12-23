package io.github.jonathanwxyz.reader;

import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // (Before the bridge starts, so the pages see it.)
        registerPlugin(ReaderAudioPlugin.class);
        super.onCreate(savedInstanceState);
        // (The pages draw their own, between the reader's bars: web/native.js.)
        getBridge().getWebView().setVerticalScrollBarEnabled(false);
        // (No stretch at the ends of a page.)
        getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
        serveBundledLibrary();
        forgetOtherServers();
    }

    /**
     * The recordings another server's pages downloaded, one the app no longer opens (as
     * after the site moved to a new address, or a build for another server): their records
     * are in that server's pages' storage, so the pages of the server now opened can't see
     * them, nor remove them. (That storage itself, its caches of books and the library,
     * stays: WebView's WebStorage.deleteOrigin leaves the Cache API alone.)
     */
    private void forgetOtherServers() {
        String own = origin(getBridge().getServerUrl());
        if (own == null) return;
        new Thread(() -> AudioFiles.getInstance(this).removeNotFrom(own)).start();
    }

    /** A URL's origin, scheme://host[:port], lower case with default ports normalized; null if invalid. */
    static String origin(String url) {
        if (url == null || url.contains("\\")) return null;
        Uri u = Uri.parse(url);
        String scheme = u.getScheme();
        String host = u.getHost();
        if (scheme == null || host == null || host.isEmpty() || u.getUserInfo() != null) return null;
        scheme = scheme.toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) return null;
        int port = u.getPort();
        boolean defaultPort = port == -1 || (scheme.equals("http") && port == 80) || (scheme.equals("https") && port == 443);
        return scheme + "://" + host.toLowerCase(Locale.ROOT) + (defaultPort ? "" : ":" + port);
    }

    /**
     * The library the app comes with (BundledLibrary), at /__app/… on the pages' own
     * server, and its fonts (BundledFonts), at /fonts/…: answered here, for the pages and
     * for their service worker alike; anything else goes on as Capacitor has it.
     */
    private void serveBundledLibrary() {
        Bridge bridge = getBridge();
        bridge.setWebViewClient(
            new BridgeWebViewClient(bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    WebResourceResponse r = bundled(request);
                    return r != null ? r : super.shouldInterceptRequest(view, request);
                }
            }
        );
        boolean resolve = bridge.getConfig().isResolveServiceWorkerRequests();
        ServiceWorkerController.getInstance()
            .setServiceWorkerClient(
                new ServiceWorkerClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        WebResourceResponse r = bundled(request);
                        if (r != null) return r;
                        return resolve ? bridge.getLocalServer().shouldInterceptRequest(request) : null;
                    }
                }
            );
    }

    private WebResourceResponse bundled(WebResourceRequest request) {
        String own = origin(getBridge().getServerUrl());
        String reqOrigin = request != null && request.getUrl() != null ? origin(request.getUrl().toString()) : null;
        if (own == null || !own.equals(reqOrigin)) return null;
        WebResourceResponse r = BundledLibrary.intercept(this, request);
        return r != null ? r : BundledFonts.intercept(this, request, own);
    }
}
