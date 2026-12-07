import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/signalr_source.dart';
import '../state/alert_effects.dart';
import '../state/providers.dart';
import 'theme/theme.dart';

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  late final TextEditingController _host;
  late bool _mock;

  @override
  void initState() {
    super.initState();
    final s = ref.read(settingsProvider);
    _host = TextEditingController(text: s.host);
    _mock = s.mock;
  }

  @override
  void dispose() {
    _host.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    await ref.read(settingsProvider.notifier).save(host: _host.text, mock: _mock);
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('INSTELLINGEN'),
        titleSpacing: AppSpace.xl,
      ),
      body: ListView(
        padding: const EdgeInsets.all(AppSpace.xl),
        children: [
          Align(
            alignment: Alignment.topLeft,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 640),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(AppSpace.xl),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('VERBINDING', style: AppText.overline),
                      const SizedBox(height: AppSpace.sm),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text('Mock mode', style: AppText.title),
                        subtitle: Text('Lokale testdata, geen backend nodig', style: AppText.body),
                        value: _mock,
                        onChanged: (v) => setState(() => _mock = v),
                      ),
                      const Divider(),
                      const SizedBox(height: AppSpace.lg),
                      TextField(
                        controller: _host,
                        enabled: !_mock,
                        style: AppText.body.copyWith(color: AppColors.ink),
                        decoration: const InputDecoration(
                          labelText: 'Backend host',
                          hintText: '192.168.1.20:5000',
                        ),
                        onChanged: (_) => setState(() {}),
                      ),
                      const SizedBox(height: AppSpace.sm),
                      Text(
                        'Hub: ${SignalRDataSource.hubUrl(_host.text)}',
                        style: AppText.label.copyWith(color: AppColors.inkTertiary),
                      ),
                      const SizedBox(height: AppSpace.xl),
                      Text('MELDINGEN', style: AppText.overline),
                      const SizedBox(height: AppSpace.sm),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text('Geluid bij kritieke meldingen', style: AppText.title),
                        subtitle: Text('Alarmgeluid + rood knipperen; uit = alleen knipperen', style: AppText.body),
                        value: ref.watch(soundEnabledProvider),
                        onChanged: (v) => ref.read(soundEnabledProvider.notifier).set(v),
                      ),
                      const SizedBox(height: AppSpace.xl),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: FilledButton.icon(
                          onPressed: _save,
                          icon: const Icon(Icons.check),
                          label: const Text('Opslaan'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
