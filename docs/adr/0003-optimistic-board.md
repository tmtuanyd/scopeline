# 3. Optimistic moves are a list replayed over the server's order

Status: accepted

## Context

A dragged card has to land at once. The request can fail, several can be on their way, and a teammate may move cards meanwhile.

## Options

1. **Change local state and restore a snapshot on failure.** With two moves in flight, restoring the first snapshot also undoes the second.
2. **React's `useOptimistic`.** It fits one form well. All pending state ends with the transition, which makes undoing one move of several, and offering to retry it, awkward.
3. **A client cache such as TanStack Query.** Solves it, and adds a second source of truth beside server components for one screen.
4. **Keep the server's order untouched and replay unanswered moves over it.**

## Decision

Option 4: `withPending` in `src/domain/board.ts`, used by `use-board-moves.ts`. A refused move leaves the list, which undoes that move and no other. An accepted move stays until the new server order arrives, so the card never jumps back in between.

A move says "put this card before that one", not "position 4", so it still makes sense when the column has changed. If the neighbour is gone, the card goes to the end. The server applies the same function under a lock on the board.

## Costs

- Our own small piece of state logic, with unit tests for overlapping failures.
- The board refreshes when the tab gets focus again, not live.

## Revisit when

Two people often work on one board at the same time. Live updates would feed the same `confirmed` order, so the replay would stay.
