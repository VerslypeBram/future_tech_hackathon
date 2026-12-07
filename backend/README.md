# Ignis backend (ASP.NET Core Minimal API + SignalR)

Single source of truth voor gebouw, brand, personen, routing en detectie.

## Starten

```bash
cd backend
dotnet run
```

Mock-modus: `dotnet run -- --mock` laat 1 nep-drone (`cf1`) een rondje door de gang vliegen, zodat viewer/app direct data zien. In Visual Studio: profiel `Ignis.Backend (mock)`.

Luistert op `http://0.0.0.0:5000` (ook bereikbaar vanaf tablet/drones op het LAN). CORS staat volledig open in Development.

- REST: `GET /api/building`
- SignalR hub: `/hub`

### Hub testen

Start de backend en open `http://localhost:5000/hub-test.html` (alleen in Development).

### SignalR-contract (`/hub`)

Records in `DTOs/` volgen het gedeelde contract (issue #1/#6), JSON in camelCase, enums als de exacte contract-strings.

| Richting | Naam | Payload | Wanneer |
|---|---|---|---|
| server → client | `Map` | `MapDto` | 1x bij connect |
| server → client | `State` | `StateDto` | 10 Hz (elke 100 ms) |
| server → client | `Alert` | `AlertDto` | na een command / event |
| client → server | `Command` | `CommandDto` `{ type, cell?, droneId? }` | tablet/viewer |

Commands: `start_mapping`, `approve_map`, `trigger_alarm`, `ignite` (+`cell`), `land_all`, `cut_link` (+`droneId`), `reset`.

Drone-kanaal `/drones` (nog te bouwen, #7): `DroneCmdDto`, `HeartbeatDto`, `HelloDto`, `TelemetryDto` in `DTOs/DroneChannelDtos.cs`.

## Mappenstructuur

| Map | Wat hoort erin |
|---|---|
| `Endpoints/` | Minimal API endpoints per onderwerp (`MapBuildingEndpoints()`, later scenario, "Kaart goedkeuren") |
| `Hubs/` | SignalR hub(s): realtime state naar viewer + tablet, telemetrie van drones, "Land all" |
| `Services/` | Domeinlogica: routing (A*), brand/rook-verspreiding, detectie, scenario-fases |
| `Repositories/` | In-memory opslag van de state (gebouw, drones, brand, personen) |
| `Interfaces/` | Contracten voor services en repositories (voor DI) |
| `Models/Entities/` | Muteerbare wereld-state: `Drone`, `Hazard`, `Person`, `RoutePath` |
| `Models/Enums/` | `CellType` + contract-enums (`Phase`, `DroneMode`, `HazardType`, ...) |
| `DTOs/` | Contract-records over de lijn (`MapDto`, `StateDto`, `AlertDto`, `CommandDto`, drone-kanaal) |
| `Config/` | Options-klassen gebonden aan `appsettings.json` |
| `Workers/` | Background tick-loop: sim updaten en state broadcasten |
| `Data/` | `fallback-map.json`: embedded fallback-map in contract-formaat (40×24) |

## Map laden

Bij opstart laadt de backend `../shared/map.json` (instelbaar via `Simulation:MapFile`). Ontbreekt dat bestand of is het ongeldig, dan gebruikt hij de embedded `Data/fallback-map.json`. In de log zie je welke: `Map loaded from ...`.

## Cells-legende (`map.cells`, row-major `index = cy*width + cx`)

`0` vloer · `1` muur · `2` deur · `3` raam · `4` uitgang

## Afspraken

- Nieuwe logica: interface in `Interfaces/`, implementatie in `Services/` of `Repositories/`, registreren in `Program.cs`.
- Nieuwe REST-route: static class in `Endpoints/` met een `Map...Endpoints()` extension, aanroepen in `Program.cs`.
- Gedeelde berichtformaten met viewer/app/drones komen ook in `/shared`.
