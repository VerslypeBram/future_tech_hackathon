import 'package:web/web.dart' as web;

void setSystemFullscreen(bool on) {
  // The browser only allows this from a user gesture (the button tap) and
  // refuses otherwise; the app layout still switches either way.
  if (on) {
    web.document.documentElement?.requestFullscreen();
  } else if (web.document.fullscreenElement != null) {
    web.document.exitFullscreen();
  }
}
