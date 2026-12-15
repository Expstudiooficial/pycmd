# The AI agent

The AI agent (More › AI agent on the phone, **AI agent** in the rail on the PC) does things on your
device for you: it works with your files, runs Python and the console, plays music, searches the
web, and builds and changes things in Creator, Office, Notes and Paint.

## Your own AI key
The agent talks to an AI provider of your choice with **your own API key**. PyCmd adds no limits
of its own: what you can do is what your provider allows.

1. Tap **🔑** at the top of the agent.
2. Pick a provider, tap **Get a key ↗**, make a key on its site and paste it in.
3. **Save** tests it at once. The model list then comes straight from the provider.

Free keys: **NVIDIA NIM** (build.nvidia.com), **Google Gemini** (aistudio.google.com),
**Groq**, **Cerebras**, **Mistral**, **Hugging Face** (monthly credits) and **OpenRouter**
(the models ending in `:free`). Paid: OpenAI, Anthropic Claude, DeepSeek, xAI Grok, Together,
Fireworks. **Custom** takes any server that speaks the OpenAI API - LM Studio, vLLM or Ollama on
your computer, or a company proxy.

Keys stay on this device (in `.pycmd/ai-keys.json` in your workspace, readable only by PyCmd) and
are sent only to the provider they belong to. The agent page never sees a saved key again - only
its last four characters.

Pick the model in the list next to the provider; **↻ Reload the list** fetches it again. Models
that can call tools natively work best (Llama 3.3 70B, Qwen, Gemini, GPT, Claude, Mistral...);
models that cannot still work, more slowly.

## Using it
- Type what you want: *"Make a clicker game in Creator"*, *"Put the trip cards in a grid"*,
  *"Make slides about volcanoes"*, *"Find free lofi music and download one"*.
- **Ask before changes** (top right) asks before anything that changes your files; **Do it**
  goes ahead; **Read only** can only look.
- Each step shows as a pill you can open to see exactly what it did.
- **Stop** stops it. Messages you send while it works wait their turn.
- **✂** compacts a long chat into a summary (it also does this by itself), **⏱** routines run a
  prompt on a schedule, **☰** your chats, **⚙** settings: how many steps per message, a token
  budget per task, your own instructions for it.

## What it can control
- **Creator**: make games, add and remove objects, write scripts, change any block's values,
  insert, move and delete blocks, and export a game as one .html that plays in any browser.
- **Notes**: make, open, rename and delete whole boards (blank or from a template), read every card
  with its position and what you selected, add, edit, move, resize, tick, arrange, link, select and
  delete cards - live, while Notes is open.
- **Office**: write and change documents, sheets, slides, flowcharts, outlines and plans.
- **Paint**: make designs from shapes and text.
- **Files, Python, the console, plugins, music, the web, themes and the screen.**

The same tools are open to other AI apps through PyCmd's MCP server (More › MCP).
