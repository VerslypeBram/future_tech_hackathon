import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/data_source.dart';
import '../data/mock_source.dart';
import '../data/signalr_source.dart';
import '../models/models.dart';

/// Overridden in `main()` with the loaded instance.
final sharedPreferencesProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError('sharedPreferencesProvider not overridden'),
);

class Settings {
  final String host;
  final bool mock;

  const Settings({required this.host, required this.mock});
}

class SettingsNotifier extends Notifier<Settings> {
  static const _hostKey = 'host';
  static const _mockKey = 'mock';
  static const defaultHost = 'localhost:5000';

  @override
  Settings build() {
    final prefs = ref.watch(sharedPreferencesProvider);
    return Settings(
      host: prefs.getString(_hostKey) ?? defaultHost,
      mock: prefs.getBool(_mockKey) ?? true,
    );
  }

  Future<void> save({required String host, required bool mock}) async {
    final prefs = ref.read(sharedPreferencesProvider);
    await prefs.setString(_hostKey, host.trim());
    await prefs.setBool(_mockKey, mock);
    state = Settings(host: host.trim(), mock: mock);
  }
}

final settingsProvider =
    NotifierProvider<SettingsNotifier, Settings>(SettingsNotifier.new);

/// Rebuilt (and the old one disposed) whenever the settings change.
final dataSourceProvider = Provider<DroneDataSource>((ref) {
  final s = ref.watch(settingsProvider);
  final DroneDataSource src = s.mock ? MockDataSource() : SignalRDataSource(s.host);
  ref.onDispose(src.dispose);
  src.connect();
  return src;
});

final mapProvider = StreamProvider<MapData>(
  (ref) => ref.watch(dataSourceProvider).maps,
);

final stateProvider = StreamProvider<StateData>(
  (ref) => ref.watch(dataSourceProvider).states,
);

final connectionStatusProvider = StreamProvider<ConnectionStatus>(
  (ref) => ref.watch(dataSourceProvider).status,
);

final alertStreamProvider = StreamProvider<Alert>(
  (ref) => ref.watch(dataSourceProvider).alerts,
);
