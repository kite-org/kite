import * as React from "react"

import { cn } from "@/lib/utils"

type CardVariant = "default" | "compact"

const CardVariantContext = React.createContext<CardVariant>("default")

function Card({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & { variant?: CardVariant }) {
  return (
    <CardVariantContext.Provider value={variant}>
      <div
        data-slot="card"
        data-variant={variant}
        className={cn(
          "bg-card text-card-foreground flex flex-col border",
          variant === "compact"
            ? "gap-0 overflow-hidden rounded-lg border-border/70 py-0 shadow-none"
            : "gap-4 rounded-xl py-4",
          className
        )}
        {...props}
      />
    </CardVariantContext.Provider>
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  const variant = React.useContext(CardVariantContext)

  return (
    <div
      data-slot="card-header"
      className={cn(
        "@container/card-header grid auto-rows-min items-start gap-2 has-data-[slot=card-description]:grid-rows-[auto_auto] has-data-[slot=card-action]:grid-cols-[1fr_auto]",
        variant === "compact"
          ? "px-3 py-2.5 [.border-b]:border-border/70 [.border-b]:pb-2.5"
          : "px-4 [.border-b]:pb-4",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn("leading-snug font-semibold text-balance", className)}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-muted-foreground text-sm text-pretty", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  const variant = React.useContext(CardVariantContext)

  return (
    <div
      data-slot="card-content"
      className={cn(
        variant === "compact" ? "px-3 pb-3 pt-1" : "px-4",
        className
      )}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  const variant = React.useContext(CardVariantContext)

  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center",
        variant === "compact"
          ? "px-3 py-2.5 [.border-t]:border-border/70 [.border-t]:pt-2.5"
          : "px-4 [.border-t]:pt-4",
        className
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
