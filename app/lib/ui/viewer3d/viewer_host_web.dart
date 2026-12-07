import 'dart:js_interop';
import 'dart:ui_web' as ui_web;

import 'package:flutter/widgets.dart';
import 'package:web/web.dart' as web;

import 'viewer_host.dart';

/// Web: the same page in an iframe, talking via postMessage.
class PlatformViewerHost implements ViewerHost {
  static int _nextId = 0;

  final void Function(String json) _onMessage;
  final String _viewType = 'drone-viewer-${_nextId++}';
  late final web.HTMLIFrameElement _iframe;
  late final JSFunction _listener;

  PlatformViewerHost(this._onMessage) {
    _iframe = web.HTMLIFrameElement()
      ..src = 'assets/assets/viewer/index.html'
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '100%';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int _) => _iframe);

    _listener = ((web.MessageEvent e) {
      if (e.source != _iframe.contentWindow) return;
      final data = e.data;
      if (data != null && data.isA<JSString>()) _onMessage((data as JSString).toDart);
    }).toJS;
    web.window.addEventListener('message', _listener);
  }

  @override
  Widget build(BuildContext context) => HtmlElementView(viewType: _viewType);

  @override
  void send(String json) => _iframe.contentWindow?.postMessage(json.toJS, '*'.toJS);

  @override
  void dispose() => web.window.removeEventListener('message', _listener);
}
