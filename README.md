# progress-band

A Claude Code mod that adds a band above the prompt, so you can see how the work is going without opening settings.

## What it shows

- **Progress:** a bar and "2 of 5 steps" when Claude keeps a task list. Without one it shows "Working" and the number of actions.
- **Time:** how long the task has run and a rough estimate of what is left, then "Done in 12 min".
- **Usage:** weekly limit, 5-hour limit and when each resets.
- **Context:** how full the context window is.
- **Warnings:** a notification once per window when the 5-hour limit passes 80% or the weekly limit passes 90%.

It draws in the terminal, the desktop app, VS Code and on mobile. Usage numbers appear after Claude's first reply in a chat, and only on plans that report limits.

## Install

In Claude Code:

```
/plugin marketplace add tadasendriukaitis/progress-band
/plugin install progress-band@progress-band
```

Then start a new chat.

## Settings

The warning thresholds are in `LIMIT_ALERTS` in `progress-band/hooks/register.tsx`.

---

**LT:** Claude Code modas, kuris virš rašymo laukelio rodo juostą su darbo progresu, likusiu laiku, savaitės ir 5 valandų limitais bei konteksto užpildymu.

Not affiliated with Anthropic. MIT license.
