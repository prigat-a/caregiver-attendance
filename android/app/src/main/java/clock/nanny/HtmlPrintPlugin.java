package clock.nanny;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens Android's print dialog for an HTML string, where "Save as PDF" is available.
 * Android's WebView ignores window.print(), so this renders the HTML in an offscreen
 * WebView and hands it to PrintManager. Hebrew/RTL is rendered by Chromium as usual.
 */
@CapacitorPlugin(name = "HtmlPrint")
public class HtmlPrintPlugin extends Plugin {

    private WebView printView; // keep a reference until printing starts

    @PluginMethod
    public void print(PluginCall call) {
        final String html = call.getString("html");
        final String name = call.getString("name", "document");
        if (html == null) {
            call.reject("missing html");
            return;
        }
        getActivity().runOnUiThread(() -> {
            WebView wv = new WebView(getActivity());
            wv.getSettings().setJavaScriptEnabled(false);
            wv.getSettings().setAllowContentAccess(false);
            wv.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                    PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(name);
                    PrintAttributes attrs = new PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .build();
                    pm.print(name, adapter, attrs);
                    call.resolve();
                }
            });
            printView = wv;
            wv.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        });
    }
}
