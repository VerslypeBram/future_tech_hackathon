using FireDrone.Backend.Interfaces;
using Microsoft.AspNetCore.Mvc;

namespace FireDrone.Backend.Controllers;

[ApiController]
[Route("api/building")]
public class BuildingController : ControllerBase
{
    private readonly IBuildingRepository _buildings;

    public BuildingController(IBuildingRepository buildings) => _buildings = buildings;

    [HttpGet]
    public IActionResult Get() => Ok(_buildings.Get());
}
