# Backend (ASP.NET Core + SignalR)

Single source of truth voor gebouw, brand, personen, routing en detectie.

## Starten

```bash
cd backend
dotnet run
```

- REST: `GET /api/building`
- SignalR hub: `/hubs/simulation`

## Mappenstructuur

| Map | Wat hoort erin |
|---|---|
| `Controllers/` | REST-endpoints (gebouw ophalen, scenario starten, "Kaart goedkeuren") |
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
- Gedeelde berichtformaten met viewer/app/drones komen ook in `/shared`.
