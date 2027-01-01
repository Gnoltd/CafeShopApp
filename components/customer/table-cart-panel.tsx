"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Minus, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { formatVND } from "@/lib/format"
import type { TableSessionCartItem, TableSessionRound } from "@/lib/supabase/table-session-data"

const STATUS_LABEL_KEY: Record<string, string> = {
  paid: "statusPaid",
  preparing: "statusPreparing",
  ready: "statusReady",
  served: "statusServed",
  completed: "statusCompleted",
  cancelled: "statusCancelled",
}

type PendingGuestCancel =
  | { type: "round"; orderId: string; roundNumber: number }
  | { type: "item"; orderId: string; itemId: string; itemLabel: string; roundNumber: number }
  | null

export function TableCartPanel({
  cartItems,
  rounds,
  unpaidTotal,
  paymentPending,
  isPlacingRound,
  placeOrderError,
  cancelRoundError,
  pendingCartItemIds,
  cancellingRoundIds,
  onUpdateQuantity,
  onRemoveItem,
  onPlaceOrder,
  onCancelRound,
  onCancelRoundItem,
  onOpenCheckBill,
}: {
  cartItems: TableSessionCartItem[]
  rounds: TableSessionRound[]
  unpaidTotal: number
  paymentPending: boolean
  isPlacingRound: boolean
  placeOrderError: string | null
  cancelRoundError?: string | null
  pendingCartItemIds: Set<string>
  cancellingRoundIds?: Set<string>
  onUpdateQuantity: (cartItemId: string, quantity: number) => void
  onRemoveItem: (cartItemId: string) => void
  onPlaceOrder: () => void
  onCancelRound?: (orderId: string) => void | Promise<void>
  onCancelRoundItem?: (orderId: string, itemId: string) => void | Promise<void>
  onOpenCheckBill: () => void
}) {
  const locale = useLocale()
  const t = useTranslations("TableSession")
  const [pendingCancel, setPendingCancel] = useState<PendingGuestCancel>(null)

  const draftSubtotal = cartItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)

  return (
    <div className="flex flex-col gap-6 px-3.5 pb-32 pt-4 sm:px-6">
      {paymentPending && (
        <p className="nb-border-sm rounded-lg bg-amber-100 px-3 py-2 text-xs font-bold text-amber-800">
          {t("paymentInProgressNote")}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-extrabold text-card-foreground">{t("draftCartTitle")}</h2>
        {cartItems.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("emptyDraftCart")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {cartItems.map((item) => {
              const isPending = pendingCartItemIds.has(item.id)
              return (
                <div
                  key={item.id}
                  className="nb-border nb-shadow flex items-center justify-between gap-3 rounded-xl bg-card p-3 aria-busy:opacity-60"
                  aria-busy={isPending}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-card-foreground">
                      {locale === "vi" ? item.nameVi : item.nameEn}
                    </p>
                    {item.note && <p className="truncate text-xs italic text-muted-foreground">{item.note}</p>}
                    <span className="text-sm font-extrabold text-price">{formatVND(item.unitPrice * item.quantity)}</span>
                  </div>
                  <div className="nb-border-sm flex h-11 shrink-0 items-center gap-1 rounded-full bg-muted px-1">
                    <button
                      type="button"
                      onClick={() => onUpdateQuantity(item.id, item.quantity - 1)}
                      disabled={isPending}
                      className="nb-border-sm nb-press-sm flex h-8 w-8 items-center justify-center rounded-full bg-card disabled:pointer-events-none"
                      aria-label={t("decreaseQuantityLabel")}
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-5 text-center text-sm font-bold">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => onUpdateQuantity(item.id, item.quantity + 1)}
                      disabled={isPending}
                      className="nb-border-sm nb-press-sm flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:pointer-events-none"
                      aria-label={t("increaseQuantityLabel")}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.id)}
                    disabled={isPending}
                    className="flex h-11 w-9 shrink-0 items-center justify-center text-muted-foreground hover:text-destructive disabled:pointer-events-none"
                    aria-label={t("removeItemLabel")}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {placeOrderError && <p className="text-xs text-destructive">{placeOrderError}</p>}
        <Button
          variant="neubrutal"
          className="h-11 w-full"
          disabled={cartItems.length === 0 || paymentPending || isPlacingRound}
          onClick={onPlaceOrder}
        >
          {isPlacingRound ? t("placingOrder") : `${t("placeOrderButton")} · ${formatVND(draftSubtotal)}`}
        </Button>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-extrabold text-card-foreground">{t("runningTabTitle")}</h2>
        {cancelRoundError && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive">
            {cancelRoundError}
          </p>
        )}
        {rounds.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noRoundsYet")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {rounds.map((round, index) => {
              const isCancelled = round.status === "cancelled"
              const canGuestCancel =
                round.status === "paid" &&
                round.paymentStatus === "pending" &&
                !paymentPending
              const isCancelling = cancellingRoundIds?.has(round.id) ?? false
              const roundNumber = index + 1
              return (
                <div
                  key={round.id}
                  className={cn(
                    "nb-border nb-shadow-sm rounded-xl bg-card p-3",
                    isCancelled && "opacity-60"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-card-foreground">
                      {t("roundLabel", { number: roundNumber })}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold",
                        isCancelled
                          ? "bg-destructive/15 text-destructive"
                          : canGuestCancel
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                            : "bg-muted text-secondary"
                      )}
                    >
                      {t(STATUS_LABEL_KEY[round.status] ?? "statusPaid")}
                    </span>
                  </div>
                  {canGuestCancel && (onCancelRound || onCancelRoundItem) && (
                    <p className="mt-1 text-[11px] text-muted-foreground">{t("roundCancellableHint")}</p>
                  )}
                  <div className="mt-1.5 space-y-1">
                    {round.items.map((item, itemIndex) => {
                      const itemTitle = `${item.quantity}x ${locale === "vi" ? item.nameVi : item.nameEn}`
                      return (
                        <div key={item.id ?? itemIndex} className="flex items-center justify-between gap-2">
                          <p
                            className={cn(
                              "min-w-0 flex-1 text-xs text-muted-foreground",
                              isCancelled && "line-through"
                            )}
                          >
                            {itemTitle}
                            {item.note && <span className="italic"> — {item.note}</span>}
                          </p>
                          {canGuestCancel && item.id && onCancelRoundItem && (
                            <button
                              type="button"
                              disabled={isCancelling}
                              onClick={() =>
                                setPendingCancel({
                                  type: "item",
                                  orderId: round.id,
                                  itemId: item.id!,
                                  itemLabel: itemTitle,
                                  roundNumber,
                                })
                              }
                              aria-label={t("cancelRoundItemLabel", { item: itemTitle })}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span
                      className={
                        isCancelled
                          ? "text-xs font-semibold text-destructive"
                          : round.paymentStatus === "paid"
                            ? "text-xs text-muted-foreground"
                            : "text-xs font-bold text-amber-700"
                      }
                    >
                      {isCancelled
                        ? t("statusCancelled")
                        : round.paymentStatus === "paid"
                          ? t("roundPaymentPaid")
                          : t("roundPaymentUnpaid")}
                    </span>
                    <div className="flex items-center gap-2">
                      {canGuestCancel && onCancelRound && (
                        <button
                          type="button"
                          disabled={isCancelling}
                          onClick={() =>
                            setPendingCancel({
                              type: "round",
                              orderId: round.id,
                              roundNumber,
                            })
                          }
                          className="rounded-lg border border-destructive/30 px-2.5 py-1 text-[11px] font-bold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
                        >
                          {t("cancelRoundButton")}
                        </button>
                      )}
                      <span
                        className={cn(
                          "text-sm font-extrabold text-price",
                          isCancelled && "text-muted-foreground line-through"
                        )}
                      >
                        {formatVND(round.total)}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pendingCancel !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCancel(null)
        }}
        title={
          pendingCancel?.type === "item"
            ? t("cancelRoundItemConfirmTitle", { item: pendingCancel.itemLabel })
            : pendingCancel
              ? t("cancelRoundConfirmTitle", { number: pendingCancel.roundNumber })
              : ""
        }
        description={
          pendingCancel?.type === "item"
            ? t("cancelRoundItemConfirmBody", { number: pendingCancel.roundNumber })
            : t("cancelRoundConfirmBody")
        }
        confirmLabel={t("cancelRoundConfirmAction")}
        onConfirm={async () => {
          if (!pendingCancel) return
          if (pendingCancel.type === "item" && onCancelRoundItem) {
            await onCancelRoundItem(pendingCancel.orderId, pendingCancel.itemId)
          } else if (pendingCancel.type === "round" && onCancelRound) {
            await onCancelRound(pendingCancel.orderId)
          }
        }}
      />

      <div className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-ink bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
          <div className="flex flex-col">
            <span className="text-xs text-muted-foreground">{t("unpaidTotalLabel")}</span>
            <span className="text-xl font-extrabold text-price">{formatVND(unpaidTotal)}</span>
          </div>
          <Button
            variant="neubrutal"
            className="h-12 px-8 text-base"
            disabled={unpaidTotal === 0 || paymentPending}
            onClick={onOpenCheckBill}
          >
            {t("checkBillButton")}
          </Button>
        </div>
      </div>
    </div>
  )
}
