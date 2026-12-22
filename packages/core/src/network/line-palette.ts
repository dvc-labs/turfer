// The colours a Turfer can give a line. To add one: a line here, with a name
// of its own, and that name in the translations under lineColour. A test
// refuses a colour that does not read as a line badge (4.5 to 1 with the
// letters the badge picks). The first twenty are those of the prototype.
export const linePalette = [
  { name: "red", color: "#E40521" },
  { name: "orange", color: "#EF7D00" },
  { name: "yellow", color: "#FFCC00" },
  { name: "lightGreen", color: "#C8D300" },
  { name: "green", color: "#15882E" },
  { name: "blue", color: "#00A6E2" },
  { name: "darkBlue", color: "#0056A4" },
  { name: "purple", color: "#8C2B87" },
  { name: "magenta", color: "#E6007E" },
  { name: "bordeaux", color: "#822A3A" },
  { name: "petrol", color: "#005460" },
  { name: "chestnut", color: "#A85E24" },
  { name: "pink", color: "#F29FC5" },
  { name: "mint", color: "#69C0AC" },
  { name: "turquoise", color: "#009CB4" },
  { name: "lightBlue", color: "#83D0F5" },
  { name: "khaki", color: "#4A5321" },
  { name: "salmon", color: "#F9C5B8" },
  { name: "steel", color: "#70A3BD" },
  { name: "cream", color: "#B59E6A" },
] as const;

export type LineColourName = (typeof linePalette)[number]["name"];
