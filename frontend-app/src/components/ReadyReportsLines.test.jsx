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

test("a continuation line takes the colour of the line it continues (same_as)", () => {
  const c = { ...chart, hline: null, tick_step: 3, labels: ["Oct", "Nov", "Dec", "Jan", "Feb"],
    series: [{ name: "Ideal", values: [0, 1, 2, 3, 4], dash: true }, { name: "Current", values: [0, 1, null, null, null] },
             { name: "Current, at the current rate", values: [null, 1, 1, 2, 2], dot: true, same_as: 1 }] };
  const { container } = render(<Lines chart={c} />);
  const lines = container.querySelectorAll("polyline");
  expect(lines[2].getAttribute("stroke")).toBe(lines[1].getAttribute("stroke"));
  expect(lines[0].getAttribute("stroke")).not.toBe(lines[1].getAttribute("stroke"));
  ["Oct", "Jan", "Feb"].forEach(l => expect(screen.getByText(l)).toBeTruthy());   // every 3rd month and the last
  expect(screen.queryByText("Nov")).toBeNull();
});

test("the CONSORT diagram shows each step and its side box", () => {
  const { ConsortDiagram } = require("./ReadyReports");
  const diagram = { type: "consort", foot: "Randomised in error: 1", steps: [
    { text: "Approached", n: "100", side: { text: "Not taken forward", n: "80 (80.0%)", lines: ["Not screened (missed): 5"] } },
    { text: "Screened", n: "20 (20.0%)" }, { text: "Randomised (babies)", n: "3 (15.0%)", lines: ["PGIMER (01): 3"] }] };
  const { container } = render(<ConsortDiagram diagram={diagram} />);
  ["Approached: 100", "Not taken forward: 80 (80.0%)", "Screened: 20 (20.0%)", "Randomised (babies): 3 (15.0%)",
   "Not screened (missed): 5", "PGIMER (01): 3", "Randomised in error: 1"].forEach(t => expect(screen.getByText(t)).toBeTruthy());
  expect(container.querySelectorAll(".rrc-main")).toHaveLength(3);
  expect(container.querySelectorAll(".rrc-has-side")).toHaveLength(1);
});

test("the line chart legend shows each line's style and the target line", () => {
  const { container } = render(<Lines chart={{ type: "line", labels: ["Oct", "Nov"], hline: 700,
    hline_label: "Target sample size: 700", series: [{ name: "Ideal", values: [0, 700], dash: true },
      { name: "Current", values: [0, 5] }, { name: "Projected", values: [0, 9], dot: true, same_as: 1 }] }} />);
  const samples = container.querySelectorAll(".rr-legend-line line");
  expect(samples).toHaveLength(3);
  expect(samples[0].getAttribute("stroke-dasharray")).toBe("6 3");
  expect(samples[1].getAttribute("stroke-dasharray")).toBeNull();
  expect(samples[2].getAttribute("stroke-dasharray")).toBe("1.5 2.5");
  expect(screen.getByText("Target sample size: 700")).toBeTruthy();
});
