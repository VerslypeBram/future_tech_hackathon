import 'package:flutter/widgets.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'viewer_host.dart';

/// Android: WebView with the page loaded from the app's assets (works offline).
class PlatformViewerHost implements ViewerHost {
  late final WebViewController _controller;

  PlatformViewerHost(void Function(String json) onMessage) {
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFF0D1117))
      ..addJavaScriptChannel('FlutterChannel', onMessageReceived: (m) => onMessage(m.message))
      ..loadFlutterAsset('assets/viewer/index.html');
  }

  @override
  Widget build(BuildContext context) => WebViewWidget(controller: _controller);

  @override
  void send(String json) {
    // JSON is a valid JS expression: pass the object literal directly.
    _controller.runJavaScript('window.viewerReceive && window.viewerReceive($json)');
  }

  @override
  void dispose() {}
}
