# PhaDinCafe

Domain language for PhaDinCafe's dine-in QR ordering, kitchen preparation, and cash settlement workflows.

## Language

**Table**:
A physical café table identified by a display number, bilingual location, and secret QR token used by guests to access ordering.
_Avoid_: Seat, station

**Guest Active Table**:
The resolved Table number and QR token remembered in a guest's browser so they can return to their active Table page.
_Avoid_: Active session table, seat selection

**Table Session**:
An active dine-in visit at a Table combining its shared Draft Cart and placed Rounds until all unpaid Rounds are settled.
_Avoid_: Dining tab, customer visit

**Draft Cart**:
Unsubmitted line items shared across devices within a Table Session before placing a Round.
_Avoid_: Personal cart, basket

**Round**:
A dine-in order submitted from a Draft Cart during a Table Session.
_Avoid_: Sub-order, ticket batch

**Bill Request**:
A guest confirmation signaling readiness to settle all unpaid Rounds of a Table Session in cash.
_Avoid_: Pay Now, checkout

**KDS Ticket**:
A staff-facing preparation record on the Kitchen Display tracking ticket acceptance and item-by-item preparation status (`preparing`, `ready`, `served`) until hand-over.
_Avoid_: Kitchen slip, prep card

**Table Settlement**:
Staff-confirmed cash or bank-transfer QR collection closing the outstanding balance across one or more consolidated unpaid Rounds for a Table.
_Avoid_: POS tender, per-item checkout

**Revenue Report**:
A manager/admin summary of settled orders grouped by shop-local business day, payment method, and top-selling Menu Items.
_Avoid_: Sales dump, financial ledger

**Menu Item**:
An orderable beverage or food product with localized names, base pricing, categories, optional Sizes, and optional Modifier Groups.
_Avoid_: Dish, SKU, catalog entry

**Bot Verification**:
A single-use human-verification gate required on staff sign-in before credentials are checked, protecting Role-gated operations against automated abuse.
_Avoid_: Captcha bypass, login filter

**Role**:
A staff capability (`staff`, `manager`, or `admin`) governing operations and management access; walk-in guests hold no Role.
_Avoid_: Account tier, permission group
