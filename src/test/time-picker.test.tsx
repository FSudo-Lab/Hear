import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TimePicker } from "@/components/time-picker";

describe("TimePicker", () => {
  it("allows numeric hour and minute input and filters invalid characters", () => {
    const onChange = vi.fn();
    render(
      <TimePicker id="time" ariaLabel="Expected end time" value="07:54" onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Expected end time" }));

    const hour = screen.getByRole("textbox", { name: "Hour" });
    expect(hour).not.toHaveAttribute("maxlength");
    fireEvent.change(hour, { target: { value: "1a2" } });
    expect(hour).toHaveValue("12");
    fireEvent.blur(hour);
    expect(onChange).toHaveBeenCalledWith("00:54");

    const minute = screen.getByRole("textbox", { name: "Minute" });
    fireEvent.change(minute, { target: { value: "5x" } });
    expect(minute).toHaveValue("5");
    fireEvent.blur(minute);
    expect(onChange).toHaveBeenCalledWith("07:05");
  });

  it("keeps AM/PM as a dropdown-only selection", () => {
    render(<TimePicker id="time" ariaLabel="Expected end time" value="07:54" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Expected end time" }));

    expect(screen.getByRole("combobox", { name: "AM or PM" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "AM or PM" })).not.toBeInTheDocument();
  });

  it("disables an hour when its selected minute is before the minimum", () => {
    render(
      <TimePicker
        id="time"
        ariaLabel="Expected end time"
        value="20:05"
        min="20:17"
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Expected end time" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Choose hour" }));

    expect(screen.getByRole("option", { name: "08" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("option", { name: "09" })).not.toHaveAttribute("aria-disabled", "true");
  });
});
