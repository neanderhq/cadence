import Image from "next/image"
export function AuthBrand() {
  return <div data-ui="auth-brand"><span data-ui="brand-mark" data-auth="" aria-hidden="true"><Image src="/product-mark.svg?v=6baaeb879c41" alt="" width={44} height={44} unoptimized /></span><span data-ui="brand-name">Neander Content Calendar</span></div>
}
export const accountFooter = "Plan, review and schedule content.";
