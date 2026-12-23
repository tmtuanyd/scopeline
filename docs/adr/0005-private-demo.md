# 5. Every visitor gets a private copy of the demo

Status: accepted

## Context

Someone judging this project should see all three roles within seconds, change anything, and not find what the previous visitor typed.

## Options

1. **One shared demo that resets every night.** Cheap. Visitors see each other's text, and one of them can spoil it for the rest.
2. **A demo that lives in the browser.** Free to run, but none of the server work would be real.
3. **A normal workspace per visitor, created on click and deleted after a day.**

## Decision

Option 3. The demo uses the same tables, policies and services as a real workspace. Integration tests seed the same story, so the demo cannot drift from what is tested. Sessions are created by a small server-only Better Auth plugin; the invented people have no password and cannot sign in any other way.

Creation is limited per address and in total. Expired workspaces are deleted by a daily job, and whenever a new one is created.

## Costs

- About a hundred rows are written per visit.
- The limit per address trusts `X-Forwarded-For`, so the app has to run behind a proxy that sets it.

## Revisit when

The total limit is reached regularly.
