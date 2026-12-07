import 'package:flutter/widgets.dart';

import 'viewer_host_io.dart' if (dart.library.js_interop) 'viewer_host_web.dart' as impl;

/// Hosts the bundled three.js page (`assets/viewer/index.html`):
/// a WebView on Android, an iframe on web. Messages are JSON strings.
abstract class ViewerHost {
  factory ViewerHost(void Function(String json) onMessage) = impl.PlatformViewerHost;

  Widget build(BuildContext context);

  /// Sends one message object (already JSON-encoded) to the page.
  void send(String json);

  void dispose();
}
