using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Models.Entities;

public class Hazard
{
    public int CellX { get; set; }
    public int CellY { get; set; }
    public HazardType Type { get; set; }
    public double Intensity { get; set; }
    public bool Discovered { get; set; }
}
