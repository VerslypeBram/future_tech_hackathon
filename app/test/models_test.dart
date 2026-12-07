import 'dart:convert';

import 'package:drone_app/data/signalr_source.dart';
import 'package:drone_app/models/models.dart';
import 'package:flutter_test/flutter_test.dart';

// Samples copied from the shared contract.
const _mapJson = '''
{ "width": 40, "height": 24, "cellSize": 0.5,
  "cells": [0,0,1,1,2,3,4],
  "rooms": [{ "id": "room3", "name": "Lokaal 3", "cells": [[10,4],[11,4]] }],
  "exits": [[0,12],[39,12]],
  "docks": [{ "id": "dock1", "x": 5.0, "y": 6.0, "z": 2.2 }] }
''';

const _stateJson = '''
{ "tick": 123, "phase": "PRE_MAPPING",
  "coverage": 0.42,
  "knownCells": [0,1,2,57],
  "drones": [{ "id": "cf1", "mode": "DOCKED", "x": 5.0, "y": 6.0, "z": 2.2, "yaw": 0,
               "battery": 0.93, "led": "#000000", "linkOk": true,
               "sensors": { "tempC": 21.0, "coPpm": 0 } }],
  "hazards": [{ "cell": [20,5], "type": "fire", "intensity": 0.8, "discovered": false }],
  "persons": [{ "id": "p1", "x": 11.2, "y": 2.4, "status": "TRAPPED", "discovered": false, "priority": 1 }],
  "routes": [{ "id": "r1", "kind": "escort", "droneId": "cf2", "points": [[11.2,2.4],[6.0,6.0]] }] }
''';

void main() {
  test('parses contract map', () {
    final m = MapData.fromJson(jsonDecode(_mapJson) as Map<String, dynamic>);
    expect(m.width, 40);
    expect(m.cellSize, 0.5);
    expect(m.cells, [0, 0, 1, 1, 2, 3, 4]);
    expect(m.rooms.single.name, 'Lokaal 3');
    expect(m.rooms.single.cells, [[10, 4], [11, 4]]);
    expect(m.exits, [[0, 12], [39, 12]]);
    expect(m.docks.single.z, 2.2);
  });

  test('parses contract state', () {
    final s = StateData.fromJson(jsonDecode(_stateJson) as Map<String, dynamic>);
    expect(s.tick, 123);
    expect(s.knownCells, {0, 1, 2, 57});
    final d = s.drones.single;
    expect(d.id, 'cf1');
    expect(d.battery, 0.93);
    expect(d.sensors.tempC, 21.0);
    expect(s.hazards.single.cell, [20, 5]);
    expect(s.persons.single.status, 'TRAPPED');
    expect(s.routes.single.points.last, [6.0, 6.0]);
  });

  test('command json only carries relevant fields', () {
    expect(const Command('land_all').toJson(), {'type': 'land_all'});
    expect(const Command('ignite', cell: [3, 4]).toJson(), {'type': 'ignite', 'cell': [3, 4]});
    expect(const Command('cut_link', droneId: 'cf1').toJson(), {'type': 'cut_link', 'droneId': 'cf1'});
  });

  test('hub url normalisation', () {
    expect(SignalRDataSource.hubUrl('192.168.1.20:5000'), 'http://192.168.1.20:5000/hub');
    expect(SignalRDataSource.hubUrl('http://host:5000/'), 'http://host:5000/hub');
    expect(SignalRDataSource.hubUrl('http://host:5000/hub'), 'http://host:5000/hub');
  });
}
