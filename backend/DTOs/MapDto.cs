namespace Ignis.Backend.DTOs;

/// <summary>Hub "Map", sent once on connect. cells: row-major, see CellType.</summary>
public record MapDto(
    int Width,
    int Height,
    double CellSize,
    int[] Cells,
    IReadOnlyList<RoomDto> Rooms,
    IReadOnlyList<int[]> Exits,
    IReadOnlyList<DockDto> Docks);

/// <summary>cells: list of [cx, cy].</summary>
public record RoomDto(string Id, string Name, IReadOnlyList<int[]> Cells);

public record DockDto(string Id, double X, double Y, double Z);
