using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Models.Entities;

public class Drone
{
    public string Id { get; set; } = "";
    public DroneMode Mode { get; set; } = DroneMode.Docked;
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double Yaw { get; set; }
    public double Battery { get; set; } = 1.0;
    public string Led { get; set; } = "#000000";
    public bool LinkOk { get; set; } = true;
    public double TempC { get; set; } = 21.0;
    public double CoPpm { get; set; }
    /// <summary>Set for drones on another floor than the live (ground) map; null = ground floor.</summary>
    public int? Floor { get; set; }
    /// <summary>Latest Multi-ranger reading from telemetry (used by exploration mapping, issue #69).</summary>
    public RangerDto? Ranger { get; set; }
}
