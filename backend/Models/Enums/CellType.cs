namespace Ignis.Backend.Models.Enums;

/// <summary>Values in map.cells (row-major, index = cy * width + cx).</summary>
public enum CellType
{
    Floor = 0,
    Wall = 1,
    Door = 2,
    Window = 3,
    Exit = 4
}
