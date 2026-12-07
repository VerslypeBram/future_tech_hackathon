import 'package:drone_app/models/models.dart';
import 'package:drone_app/ui/labels.dart';
import 'package:drone_app/ui/widgets/drone_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

// 6x4 grid, cell 1 m. Room "Lokaal 3" = cells (1..2, 0..1); its door is (1,2);
// the corridor is row 3.
MapData _map() => const MapData(
      width: 6,
      height: 4,
      cellSize: 1,
      cells: [
        1, 1, 1, 1, 1, 1, //
        1, 0, 0, 1, 1, 1,
        1, 2, 1, 1, 1, 1,
        0, 0, 0, 0, 0, 0,
      ],
      rooms: [
        Room(id: 'room3', name: 'Lokaal 3', cells: [[1, 1], [2, 1]]),
      ],
    );

Drone _drone({DroneMode mode = DroneMode.guidingFirefighters, String led = '#ffffff', double x = 1.5, double y = 3.2}) =>
    Drone(
      id: 'cf1',
      mode: mode,
      x: x,
      y: y,
      z: 1.2,
      yaw: 0,
      battery: 0.8,
      led: led,
      linkOk: true,
      sensors: const Sensors(),
    );

void main() {
  test('finds the room behind the nearest door', () {
    expect(doorRoomName(_drone(), _map()), 'Lokaal 3');
  });

  test('no room name when no door is near', () {
    expect(doorRoomName(_drone(x: 5.5, y: 3.5), _map(), maxMeters: 1.5), isNull);
  });

  test('chip: lit door vs. still flying', () {
    expect(droneStyle(_drone()).label, 'Deur verlicht');
    expect(droneStyle(_drone(led: '#000000')).label, 'Naar deur');
    expect(droneStyle(_drone(mode: DroneMode.scanning, led: '#000000')).label, 'Scannen');
  });

  testWidgets('card shows the lit door and room', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: DroneCard(drone: _drone(), roomName: 'Lokaal 3')),
    ));
    expect(find.text('Deur verlicht'), findsOneWidget);
    expect(find.textContaining('Lokaal 3'), findsOneWidget);
  });
}
