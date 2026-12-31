---
name: comfy-use
description: "How to generate images, video and 3D assets on a ComfyUI server through the rheingold comfy_* tools. Mandatory before any comfy_* call. Owner personas: Lion (images, 3D assets and architectural visuals), Nyx (video). Use whenever an agency task needs a generated asset from ComfyUI."
owner persona: lion, nyx
last-updated: 2026-12-20
---

# ComfyUI: use

## Owners

Exactly two roles may call `comfy_generate`, each for its own kind:

| Persona (generic id in the examples) | Kind |
|---|---|
| Lion, art director (`art-director`; the 3d examples use `architectural-designer`) | image, 3d, architectural visuals |
| Nyx, video director (`video-director`) | video |

The example templates in `.agents/packages/comfy/examples/` use the generic ids; the workspace templates in `VAULT/8-ComfyUI Production/workflows/` use `lion` and `nyx` in the `owners` field of every `<template>.meta.json`. No other persona may call `comfy_generate`; the tool refuses a persona that is not an owner of the template. Other personas may read `comfy_status`, `comfy_templates` and `comfy_job`.

## Before calling

1. Read this skill. Load the comfy_* tools if they are deferred.
2. `comfy_status`: the server must answer `ok: true`. If not, report the reason and stop (see setup below).
3. `comfy_templates`: pick a template of your kind where you are an owner. A template marked `example: true` works only when the server has the models and nodes in `requires`.

## Flow

1. The agency lead gives the brief (post id, purpose, format).
2. Pick the template. Draft the params (prompt, seed, image paths) and a job label with a digit, such as `p03-hero`, in your section of the month's content file. Nothing is generated yet.
3. Ask for the user's go with the drafted jobs, the template and the cost. The `generate-gate` hook (ADR 0014) opens `comfy_generate`, like every generation tool, only in a turn where the user's own message says `go generate`. Agents and spawned children cannot open it.
4. `comfy_generate` with `template`, `params`, `persona` (your id), `label`, and `destination` = the brand's asset folder for the month (`VAULT/3-Agency/<Platform>/<Brand>/3-Content/<YYYY-MM>/assets/`). It returns a `jobId`.
5. `comfy_job` with the `jobId` until `status` is `done` or `failed`. When done it downloads the outputs once into the destination as `<label>-NN.<ext>` and returns the paths. Use `comfy_cancel` for a job that is no longer needed.
6. Note the job id, output paths, run time and cost in your section, then hand over: brand manager review, then Lizzy's gate, then the user's approval ("approve P03").

## Rules

- Never publish or schedule a generation; publishing belongs to the social media manager after the user's approval.
- Never use a generation that was not approved.
- Every job is recorded in the jobs log (`VAULT/8-ComfyUI Production/jobs.jsonl`: persona, template, params hash, prompt id, status, outputs, times). Pass `cost` (for example "local GPU, no charge") so the log carries cost and time.
- Once a post is final, delete the rejected candidates from `assets/`; nothing unused stays.
- Do not change server settings, models or the token. The token lives only in the env.
- A spawned child never calls comfy_* generation tools.

## Setup in this workspace

- ComfyUI runs on a separate GPU machine, not on this Mac. Until `RHEINGOLD_COMFY_URL` (and `RHEINGOLD_COMFY_TOKEN` if a proxy guards it) is set in the host env, `comfy_status` reports `configured: false` and nothing is generated. Never write the address or the token into a file.
- Workflows live in `<workspace>/VAULT/8-ComfyUI Production/workflows/` (env `RHEINGOLD_COMFY_WORKFLOWS` in the four host MCP configs) (`<name>.json` exported with "Save (API Format)" plus `<name>.meta.json`); examples ship in `.agents/packages/comfy/examples/workflows/`.
- Check with `comfy_status`. Jobs are logged in `<workspace>/VAULT/8-ComfyUI Production/jobs.jsonl`; outputs are downloaded into the brand asset folder you pass as `destination`.

## Active setup: SSH tunnel

- ComfyUI (Comfy Desktop on the Windows GPU PC) stays bound to 127.0.0.1:8188; no `--listen`, port 8188 is closed.
- The Mac reaches it through an SSH tunnel: `ssh -f -N -o HostName="$COMFY_WIN_HOST" -o User="$COMFY_WIN_USER" comfy-win`. Address, user and host key fingerprint are env vars from the user's secrets file (sourced by `~/.zshrc`; never read or print it); the alias in `~/.ssh/config` holds only the key and the forward. Run it in a login shell (`zsh -ic '...'`) if the env is missing. Then `comfy_status` works on the default `http://127.0.0.1:8188`; `RHEINGOLD_COMFY_URL` stays unset.
- Windows side: OpenSSH Server (automatic start), key-only login, firewall rule `OpenSSH-Server-In-TCP` open to the Mac's address only. The Mac key (in the user's profile folder `ssh/`, path set in `~/.ssh/config`; never read it) is tunnel-only (`restrict,port-forwarding,permitopen="127.0.0.1:8188"`): no shell, no commands.
- The tunnel closes when the Mac sleeps or the PC restarts: check with `comfy_status`, reopen with the command above. If the Mac's LAN address changes, the Windows firewall rule must be updated (the user, elevated).
- ComfyUI must be running on the PC (Comfy Desktop); the Windows Claude session (Remote Control) can start it on request.

## Remote setup (the Windows GPU desktop over LAN or VPN)

- ComfyUI on the workstation listens beyond localhost (`python main.py --listen 0.0.0.0 --port 8188`), reachable only on the LAN or VPN.
- The host env sets `RHEINGOLD_COMFY_URL=http://<host>:8188`, and `RHEINGOLD_COMFY_TOKEN` when a reverse proxy with a bearer token guards the server (ComfyUI has no auth of its own).
- Workflows, the jobs log and the downloaded outputs stay in the workspace; only inputs and outputs travel over HTTP. Check with `comfy_status`.
