# Ignis backend (ASP.NET Core Minimal API + SignalR)

Single source of truth voor gebouw, brand, personen, routing en detectie.

## Starten

```bash
cd backend
dotnet run
```

Luistert op `http://0.0.0.0:5000` (ook bereikbaar vanaf tablet/drones op het LAN). CORS staat volledig open in Development.

- REST: `GET /api/building`
- SignalR hub: `/hub`

### Hub testen

Start de backend en open `http://localhost:5000/hub-test.html` (alleen in Development).

### SignalR-contract (`/hub`)

| Richting | Naam | Payload | Wanneer |
|---|---|---|---|
| server → client | `Map` | `Building` | 1x bij connect |
| server → client | `State` | `SimulationStateDto` | 10 Hz (elke 100 ms) |
| server → client | `Command` | `CommandDto` | doorgestuurd na een geldig commando |
| client → server | `Command` | `CommandDto` `{ type, droneId?, payload? }` | tablet/viewer |
| client → server | `SendTelemetry` | `DroneTelemetryDto` | drone-laag |

Commando's: `StartMapping`, `ApproveMap`, `StartFireAlarm`, `StartEscort`, `LandAll`, `Reset`.

## Mappenstructuur

| Map | Wat hoort erin |
|---|---|
| `Endpoints/` | Minimal API endpoints per onderwerp (`MapBuildingEndpoints()`, later scenario, "Kaart goedkeuren") |
| `Hubs/` | SignalR hub(s): realtime state naar viewer + tablet, telemetrie van drones, "Land all" |
| `Services/` | Domeinlogica: routing (A*), brand/rook-verspreiding, detectie, scenario-fases |
| `Repositories/` | In-memory opslag van de state (gebouw, drones, brand, personen) |
| `Interfaces/` | Contracten voor services en repositories (voor DI) |
| `Models/Entities/` | Domeinobjecten: `Building`, `Room`, `Drone`, `FireCell`, `Person` |
| `Models/Enums/` | `CellType`, `ScenarioPhase` |
| `DTOs/` | Berichten over de lijn (SignalR/REST) |
| `Config/` | Options-klassen gebonden aan `appsettings.json` |
| `Workers/` | Background tick-loop: sim updaten en state broadcasten |
| `Data/buildings/` | Grid-JSON van het gebouw |

## Grid-legende (`Data/buildings/building.json`)

`#` muur · `.` vloer · `D` deur · `E` uitgang · `K` laaddock

## Afspraken

- Nieuwe logica: interface in `Interfaces/`, implementatie in `Services/` of `Repositories/`, registreren in `Program.cs`.
- Nieuwe REST-route: static class in `Endpoints/` met een `Map...Endpoints()` extension, aanroepen in `Program.cs`.
- Gedeelde berichtformaten met viewer/app/drones komen ook in `/shared`.
