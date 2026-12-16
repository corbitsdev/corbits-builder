# Product requirements exemplar

A realistic example for a neighborhood gym class booking app. Match this structure, tone, and level of detail using facts from the current project.

```markdown
## In short

- Members **browse the weekly schedule, book open spots, and cancel bookings**, while staff **manage rosters, mark attendance, and edit classes**.
- **Payments stay at the front desk** and **waitlists stay out of version one** to keep launch simple.
- **Cancellation closes two hours before class**; change this rule if your gym policy differs.

## Problem and goals

Members book classes by texting the front desk. Staff copy each text into a spreadsheet, which causes wrong rosters and double-booked classes.

Success looks like:

- A full class refuses the next booking the moment the last spot fills.
- Staff open a live roster without copying messages by hand.
- Members view and manage only their own bookings.

## Users and access

- **Members (about 300)**: Sign in with email and password. View open classes, book spots, cancel their own bookings, and view only their own history.
- **Staff (4)**: Sign in with staff accounts. View all rosters, mark attendance, create or edit classes, and import schedules.

## Core experience and screens

- **Weekly timetable**: Lists each class by day with title, instructor, start time, duration, spots left, and a Book or Full badge.
  - Actions: Filter by day, tap Book, or open class details.
  - Empty state: "No classes scheduled for this week."
  - Errors: If the last spot fills before confirmation, show "This class is now full" and refresh spots left.
- **My bookings**: Lists upcoming classes for the signed-in member, soonest first, with title, date, start time, and Cancel action.
  - Actions: Cancel an eligible booking or open class details.
  - Empty state: "You have no upcoming classes" with a link to Weekly timetable.
  - Errors: Inside two hours of class start, disable Cancel and show "Cancellation closes two hours before class."
- **Staff roster**: Shows one class with capacity count, attendee list (name, email, status), and Attended or No-show toggles.
  - Actions: Mark attendance, add a walk-in member, or remove a booking.
  - Empty state: "No members booked yet."
  - Errors: If an attendance update fails to save, revert the toggle and show "Could not save attendance. Try again."
- **Timetable manager (staff)**: Table of scheduled classes with Add class, Edit, Cancel class, and Import spreadsheet actions.
  - Fields per class: Title, instructor, day, start time, duration, capacity.
  - Empty state: "No classes yet. Add a class or import a schedule."
  - Errors: Highlight invalid rows during import, skip them, and show the exact row number and problem.

## User stories and acceptance criteria

- **US-1**: As a member, I want to book a spot in an open class, so that my place is reserved without texting the desk.
- **US-2**: As a member, I want full classes blocked from booking, so that classes never overfill.
- **US-3**: As a member, I want to cancel up to two hours before class, so that another member can take my spot.
- **US-4**: As a staff member, I want to open a live roster and mark attendance, so that I stop copying texts into a spreadsheet.
- **US-5**: As a staff member, I want to import the existing weekly schedule file, so that I do not retype every class.

Acceptance criteria:

- **AC-1 (US-1)**: Book an open class on Weekly timetable. Spots left drops by one, the class appears in My bookings, and one confirmation email arrives.
- **AC-2 (US-2)**: Attempt to book a class with zero spots left. Booking fails, the button reads "Full", and the roster count stays at capacity.
- **AC-3 (US-3)**: Open a booking starting in 90 minutes on My bookings. Cancel is disabled and states the two-hour cutoff.
- **AC-4 (US-4)**: Open Staff roster for a booked class, mark a member Attended, and reload the page. The Attended state persists.
- **AC-5 (US-5)**: Upload a schedule spreadsheet with one invalid row. Valid classes appear on Weekly timetable and the skipped row shows its row number and reason.

## Quality and hosting needs

- **Speed**: Screens load within two seconds on mobile connections; booking confirmation finishes within one second.
- **Accessibility**: Every screen meets WCAG 2.1 AA, supports keyboard navigation, and stays usable on phones and desktop screens.
- **Privacy and access**: Members view only their own bookings. Passwords stay hashed and never appear in logs or exports.
- **Hosting needs**: Data must persist across app updates and restarts. Support up to 50 concurrent users during peak sign-ups within a $20 monthly budget.
- **Outside accounts**: The gym provides one email delivery account for booking confirmations.

## Out of scope and assumptions

Out of scope:

- In-app payments or memberships (payments stay at the front desk).
- Waitlists and automatic spot promotion (deferred to version two).
- Native mobile apps (members use phone web browsers).

Assumptions:

- Cancellation closes two hours before class start.
- Staff import the existing schedule once from a spreadsheet with one row per class.
```
