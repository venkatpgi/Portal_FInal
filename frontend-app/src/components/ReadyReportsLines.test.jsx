import React from "react";
import { render, screen } from "@testing-library/react";
import { Lines } from "./ReadyReports";

jest.mock("../api/axios", () => ({ get: jest.fn() }));
jest.mock("./PortalDateInput", () => () => null);

const chart = {
  type: "line", title: "Cumulative babies", labels: ["1", "2", "3"], hline: 10, hline_label: "Target: 10",
  series: [
    { name: "Planned", values: [3, 7, 10], dash: true },
    { name: "Actual", values: [1, 2, null] },
    { name: "Forecast", values: [null, 2, 4], dot: true },
  ],
};

test("draws one line per series with a point, the legend and the target line", () => {
  const { container } = render(<Lines chart={chart} />);
  expect(screen.getByText("Cumulative babies")).toBeTruthy();
  ["Planned", "Actual", "Forecast"].forEach(n => expect(screen.getByText(n)).toBeTruthy());
  expect(screen.getByText("Target: 10")).toBeTruthy();
  const lines = container.querySelectorAll("polyline");
  expect(lines).toHaveLength(3);
  expect(lines[1].getAttribute("points").split(" ")).toHaveLength(2);   // null left out
  expect(lines[0].getAttribute("stroke-dasharray")).toBe("6 3");
});
