"use client";

import type { ComponentProps } from "react";
import { Select, SelectContent, SelectTrigger, SelectValue } from "./select";

type Props = Pick<ComponentProps<typeof Select>, "value" | "onValueChange" | "disabled" | "children"> & Pick<ComponentProps<typeof SelectTrigger>, "id" | "aria-label" | "aria-describedby" | "aria-invalid">;

export function SelectField({ value, onValueChange, disabled, children, ...props }: Props) {
  return <Select value={value} onValueChange={onValueChange} disabled={disabled}>
    <SelectTrigger className="w-full min-w-0" {...props}><SelectValue /></SelectTrigger>
    <SelectContent>{children}</SelectContent>
  </Select>;
}
