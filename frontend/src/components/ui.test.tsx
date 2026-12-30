import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "./ui";

describe("Button", () => {
  it("renders its label and disabled state", () => {
    render(<Button disabled>Enviar mensaje</Button>);
    expect(screen.getByRole("button", { name: "Enviar mensaje" })).toBeDisabled();
  });
});