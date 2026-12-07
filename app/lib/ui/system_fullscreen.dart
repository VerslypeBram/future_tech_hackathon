import 'system_fullscreen_io.dart' if (dart.library.js_interop) 'system_fullscreen_web.dart' as impl;

/// Hides the system bars (Android immersive) or puts the browser page in
/// fullscreen (web), for the demo.
void setSystemFullscreen(bool on) => impl.setSystemFullscreen(on);
