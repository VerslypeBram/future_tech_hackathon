namespace Ignis.Backend.DTOs;

/// <summary>
/// GET /api/building/explored: the floor as the drones mapped it themselves (issue #69).
/// cells row-major (index = cy * width + cx): 0 = unknown, 1 = free, 2 = wall/obstacle.
/// </summary>
public record ExploredMapDto(int Width, int Height, double CellSize, int[] Cells);
