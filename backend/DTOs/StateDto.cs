using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.DTOs;

/// <summary>Hub "State", broadcast at 10 Hz.</summary>
public record StateDto(
    long Tick,
    Phase Phase,
    double Coverage,
    IReadOnlyList<int> KnownCells,
    IReadOnlyList<DroneStateDto> Drones,
    IReadOnlyList<HazardDto> Hazards,
    IReadOnlyList<PersonDto> Persons,
    IReadOnlyList<RouteDto> Routes);

public record DroneStateDto(
    string Id,
    DroneMode Mode,
    double X,
    double Y,
    double Z,
    double Yaw,
    double Battery,
    string Led,
    bool LinkOk,
    SensorsDto Sensors);

public record SensorsDto(double TempC, double CoPpm);

/// <summary>cell: [cx, cy].</summary>
public record HazardDto(int[] Cell, HazardType Type, double Intensity, bool Discovered);

public record PersonDto(string Id, double X, double Y, PersonStatus Status, bool Discovered, int Priority);

/// <summary>points: list of [x, y] in meters.</summary>
public record RouteDto(string Id, RouteKind Kind, string DroneId, IReadOnlyList<double[]> Points);
