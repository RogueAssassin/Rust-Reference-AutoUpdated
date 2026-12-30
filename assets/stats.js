// Prefab file names of the building pieces, and what players call them, in the order of the building plan.
export const PIECES = {
  foundation: "Foundation", "foundation.triangle": "Triangle foundation", "foundation.steps": "Foundation steps", ramp: "Ramp",
  wall: "Wall", "wall.half": "Half wall", "wall.low": "Low wall", "wall.doorway": "Doorway", "wall.window": "Window frame", "wall.frame": "Wall frame",
  floor: "Floor", "floor.triangle": "Triangle floor", "floor.frame": "Floor frame", "floor.triangle.frame": "Triangle floor frame",
  "block.stair.lshape": "L-shaped stairs", "block.stair.ushape": "U-shaped stairs", "block.stair.spiral": "Spiral stairs", "block.stair.spiral.triangle": "Triangle spiral stairs",
  roof: "Roof", "roof.triangle": "Triangle roof",
};
// Which slot of an item's protection and which effect type is which.
export const PROTECTION = [[9, "Projectile"], [10, "Melee"], [14, "Bite"], [17, "Radiation"], [18, "Cold"], [16, "Explosion"], [21, "Arrow"], [20, "Electric shock"], [12, "Fall"]];
export const EFFECTS = ["Calories", "Hydration", "Heart rate", "Poison", "Radiation", "Bleeding", "Health", "Health over time"];
