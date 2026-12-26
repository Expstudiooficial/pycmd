#!/usr/bin/env python3
"""How cloud dictionary 1 was built. It is FROZEN: this never overwrites it.

    python3 tools/make_pack_dict.py --try     (size on held-out files, writes nothing)

Cloud files packed with a dictionary can only be read with those very bytes, so
`pycmd_teach/pack_dict.py` and `website/lib/pycmd-dict.js` must never change once
a file has been stored with them. A better dictionary is a NEW one with a new
format number (see cloudpack.py and pycmd-api.js), kept beside this one.

Made only from this repository's own text and the generic snippets below - never
from anybody's files. Held out of it, and used by tools/test_compress.py to
measure: the examples, the plugins, the tests and the packages.
"""

from __future__ import annotations

import base64
import collections
import glob
import hashlib
import heapq
import os
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY_OUT = os.path.join(ROOT, "app", "src", "main", "python", "pycmd_teach", "pack_dict.py")
JS_OUT = os.path.join(ROOT, "website", "lib", "pycmd-dict.js")
SIZE = 32500  # zlib reaches back 32,506 bytes at most

TRAIN = [
    "app/src/main/python/**/*.py",
    "app/src/main/assets/web/*.js",
    "app/src/main/assets/web/*.html",
    "app/src/main/assets/web/*.css",
    "app/src/main/assets/web/tools/*",
    "app/src/main/assets/web/studio/*.js",
    "app/src/main/assets/docs/*.md",
    "website/home/index.html",
]
# Never in the dictionary: it would only be measuring itself.
NOT_TRAIN = ("pack_dict.py", "cloudpack.py")

# What small files of people learning to code, and PyCmd's own tools, look like.
# The last bytes are the cheapest to point at, so the commonest things go last.
SEED = r'''
Lorem ipsum dolor sit amet. Shopping list: milk, eggs, bread. TODO: remember to finish the homework project.
name,age,score,date,email,city,country,total,price,quantity
Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday January February March April May June July August September October November December 2026-01-01 2027-
#include <stdio.h>
#include <stdlib.h>
int main(void) {
    printf("Hello, world!\n");
    for (int i = 0; i < n; i++) {
    return 0;
}
public static void main(String[] args) { System.out.println("");
package main
import "fmt"
func main() { fmt.Println("")
fn main() { println!("{}", value); let mut total = 0;
SELECT * FROM users WHERE id = ? ORDER BY name; CREATE TABLE IF NOT EXISTS (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO VALUES (
{"name": "my-project", "version": "1.0.0", "description": "", "main": "index.js", "scripts": {"start": "node index.js", "test": ""}, "dependencies": {}, "author": "", "license": "MIT"}
[Content_Types].xml_rels/.relsdocProps/app.xmldocProps/core.xmlword/_rels/document.xml.relsword/document.xmlword/styles.xmlword/settings.xmlword/theme/theme1.xmlxl/workbook.xmlxl/_rels/workbook.xml.relsxl/worksheets/sheet1.xmlxl/sharedStrings.xmlxl/styles.xmlppt/presentation.xmlppt/slides/slide1.xml
<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> </w:t></w:r></w:p></w:body></w:document>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t></t></is></c><c r="B1" s="1"><v>0</v></c></row></sheetData></worksheet>
{"pyoffice":1,"type":"quill","name":"Quill 1","data":{"html":"<h1>Untitled</h1><p>Start typing here\u2026</p><h2></h2><ul><li></li></ul><p><b></b> <i></i></p>"}}
{"pyoffice":1,"type":"md","name":"Markdown 1","data":{"t":"# Hello\n\nWrite **Markdown** here.\n\n- a list\n- with items\n\n> a quote\n\n| A | B |\n|---|---|\n| 1 | 2 |\n"}}
{"pyoffice":1,"type":"cells","name":"Cells 1","data":{"rows":30,"cols":8,"v":{"A1":"Item","B1":"Qty","C1":"Price","D1":"Total","A2":"","B2":"10","C2":"1.5","D2":"=B2*C2","A3":"","B3":"3","C3":"12","D3":"=B3*C3","A4":"Total","B4":"=SUM(B2:B3)","D4":"=SUM(D2:D3)","E2":"=AVERAGE(","F2":"=IF("},"f":{"C2":"cur","C3":"cur","D2":"cur","D3":"cur","D4":"cur"},"w":{},"sheets":[],"cur":0}}
{"pyoffice":1,"type":"deck","name":"Deck 1","data":{"theme":0,"tr":"fade","slides":[{"bg":"#ffffff","els":[{"t":"text","x":80,"y":170,"w":800,"h":120,"text":"Your title","size":72,"c":"#111827","b":1,"al":"left"}]}]}}
{"nodes":[{"id":"","t":"First idea","k":[]}]} {"ev":[],"tk":[{"id":"","t":"","done":false,"date":""}]} {"qs":[{"id":"","q":"","ty":"text","o":"","r":1}],"resp":[]} {"fields":[{"id":"","n":"Title","ty":"text","o":""}],"recs":[{"id":"","v":{}}]} "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA" "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDA"
{"boards": {"b1": {"name": "My board", "cards": [{"id": "c19a", "type": "heading", "x": 80, "y": 50, "w": 360, "h": 60, "text": "", "color": "none"}, {"id": "c19b", "type": "frame", "x": 40, "y": 40, "w": 320, "h": 520, "text": "To do", "color": "blue"}, {"id": "c19c", "type": "todo", "x": 400, "y": 150, "w": 250, "h": 180, "text": "Doing", "color": "green", "items": [{"t": "", "done": false}, {"t": "", "done": true}]}, {"id": "c19d", "type": "note", "x": 420, "y": 260, "w": 220, "h": 90, "text": "Idea", "color": "yellow"}], "links": [{"id": "l19a", "from": "c19a", "to": "c19b", "label": "", "style": "arrow"}], "view": {"x": 0, "y": 0, "z": 1}, "saved": 17}}, "current": "b1", "deleted": {}}
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>My Website</title>
    <link rel="stylesheet" href="style.css">
</head>
<body>
    <header>
        <h1>Welcome to my website</h1>
        <nav><ul><li><a href="#home">Home</a></li><li><a href="#about">About</a></li><li><a href="#contact">Contact</a></li></ul></nav>
    </header>
    <main>
        <section class="container" id="about">
            <h2>About me</h2>
            <p>This is a paragraph.</p>
            <img src="image.png" alt="">
            <form><label for="name">Name:</label><input type="text" id="name" placeholder="Your name"><button type="submit">Send</button></form>
            <div class="card"><table><tr><th></th></tr><tr><td></td></tr></table></div>
        </section>
    </main>
    <footer><p>&copy; 2026</p></footer>
    <script src="script.js"></script>
</body>
</html>
* {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
}
body {
    font-family: Arial, Helvetica, sans-serif;
    background-color: #f4f4f4;
    color: #333333;
    line-height: 1.6;
}
.container {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    max-width: 800px;
    margin: 0 auto;
    padding: 20px;
    border-radius: 8px;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
    font-size: 16px;
    text-align: center;
    width: 100%;
    height: 100vh;
    cursor: pointer;
    transition: all 0.3s ease;
}
button:hover { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); transform: translateY(-2px); }
@media (max-width: 600px) { .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 1rem; } }
const button = document.getElementById("button");
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
button.addEventListener("click", function () {
    const input = document.querySelector("#input").value;
    document.getElementById("output").textContent = `Hello, ${input}!`;
    let score = 0;
    for (let i = 0; i < items.length; i++) {
        console.log(items[i]);
    }
    items.forEach((item) => { const li = document.createElement("li"); li.innerHTML = item; list.appendChild(li); });
});
async function loadData() { try { const response = await fetch(url); const data = await response.json(); return data; } catch (error) { console.error(error); } }
setInterval(update, 1000); window.requestAnimationFrame(draw); localStorage.setItem("data", JSON.stringify(data)); Math.floor(Math.random() * 10);
# My Project

## How to run

```python
python main.py
```

- [ ] First task
- [x] Done
import os
import sys
import json
import time
import math
import random
import datetime
from datetime import datetime
from flask import Flask, render_template, request, jsonify
import requests
import turtle
import tkinter as tk
import pygame

app = Flask(__name__)

@app.route("/")
def index():
    return render_template("index.html")

t = turtle.Turtle()
t.forward(100)
t.right(90)
screen = pygame.display.set_mode((800, 600))
for event in pygame.event.get():
    if event.type == pygame.QUIT:

class Player:
    def __init__(self, name, score=0):
        self.name = name
        self.score = score
        self.items = []

    def __str__(self):
        return f"{self.name}: {self.score}"

def load_data(filename="data.json"):
    if not os.path.exists(filename):
        return []
    with open(filename, "r", encoding="utf-8") as file:
        return json.load(file)

def save_data(data, filename="data.json"):
    with open(filename, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)

def add_task(tasks, task):
    tasks.append({"title": task, "done": False})
    print(f"Added: {task}")

def calculate(a, b, operator):
    if operator == "+":
        return a + b
    elif operator == "-":
        return a - b
    elif operator == "*":
        return a * b
    elif operator == "/":
        if b == 0:
            raise ValueError("Cannot divide by zero")
        return a / b

def main():
    print("Welcome to the game!")
    print("=" * 30)
    secret = random.randint(1, 100)
    attempts = 0
    numbers = [int(x) for x in input("Enter numbers: ").split()]
    total = sum(numbers)
    average = total / len(numbers) if numbers else 0
    while True:
        print("\n1. Add\n2. Show all\n3. Remove\n4. Quit")
        choice = input("Choose an option: ").strip().lower()
        if choice == "1":
            name = input("What is your name? ")
            print(f"Hello, {name}!")
        elif choice == "2":
            for index, item in enumerate(items, start=1):
                print(f"{index}. {item}")
        elif choice == "3":
            break
        else:
            print("Invalid choice, please try again.")
        try:
            guess = int(input("Enter your guess: "))
        except ValueError:
            print("Please enter a number.")
            continue
        for i in range(1, 11):
            if i % 2 == 0:
                print("Even number:", i)
        print(f"The result is {result:.2f}")
    return True

if __name__ == "__main__":
    main()
'''


def documents(patterns):
    for pattern in patterns:
        for path in sorted(glob.glob(os.path.join(ROOT, pattern), recursive=True)):
            if os.path.isfile(path) and os.path.basename(path) not in NOT_TRAIN:
                with open(path, "rb") as handle:
                    yield handle.read().replace(b"\r\n", b"\n")


def mine(docs, budget, seed, k=6, length=64, step=16):
    """The segments whose k-byte pieces appear in the most documents, each piece
    counted once; the best of them last."""
    seen_in = collections.Counter()
    for doc in docs:
        seen_in.update({doc[i:i + k] for i in range(len(doc) - k + 1)})
    covered = {seed[i:i + k] for i in range(len(seed) - k + 1)}

    def score(segment):
        pieces = {segment[i:i + k] for i in range(len(segment) - k + 1)}
        return sum(seen_in[p] for p in pieces - covered if seen_in[p] > 2)

    heap, taken_at = [], set()
    for number, doc in enumerate(docs):
        for at in range(0, len(doc) - length, step):
            value = score(doc[at:at + length])
            if value:
                heap.append((-value, number, at))
    heapq.heapify(heap)
    chosen, total = [], 0
    while heap and total + length <= budget:
        old, number, at = heapq.heappop(heap)
        segment = docs[number][at:at + length]
        value = score(segment)
        if heap and value < -heap[0][0]:
            heapq.heappush(heap, (-value, number, at))  # worth less by now
            continue
        if not value:
            break
        chosen.append(segment)
        total += length
        covered.update(segment[i:i + k] for i in range(len(segment) - k + 1))
    return b"".join(reversed(chosen))


def build() -> bytes:
    seed = SEED.encode("utf-8")
    docs = list(documents(TRAIN))
    return (mine(docs, SIZE - len(seed), seed) + seed)[-SIZE:]


def size_with(data: bytes, zdict: bytes) -> int:
    c = zlib.compressobj(9, zlib.DEFLATED, -15, 9, 0, zdict) if zdict else \
        zlib.compressobj(9, zlib.DEFLATED, -15, 9)
    return min(len(data) + 1, len(c.compress(data) + c.flush()) + 1)


def main():
    if "--try" in sys.argv:
        zdict = build()
        files = list(documents(["app/src/main/assets/examples/**/*.py",
                                "app/src/main/assets/plugins/*/*"]))
        files = [f for f in files if not f.startswith(b"\x89PNG")]
        raw = sum(map(len, files))
        print(f"dictionary {len(zdict)} bytes; {len(files)} held-out files, {raw} bytes: "
              f"{sum(size_with(f, b'') for f in files)} deflated, "
              f"{sum(size_with(f, zdict) for f in files)} with the dictionary")
        return 0
    if os.path.exists(PY_OUT) or os.path.exists(JS_OUT):
        print("Dictionary 1 already exists and is frozen. Nothing written.")
        return 1
    zdict = build()
    digest = hashlib.sha256(zdict).hexdigest()
    text = base64.b64encode(zdict).decode("ascii")
    lines = [text[i:i + 96] for i in range(0, len(text), 96)]
    with open(PY_OUT, "w", encoding="utf-8", newline="\n") as out:
        out.write('"""Cloud dictionary 1. FROZEN FOR EVER: files in cloud storage are packed with it\n'
                  "and cannot be read without these exact bytes. The website has the same ones\n"
                  '(website/lib/pycmd-dict.js). Made by tools/make_pack_dict.py."""\n\n'
                  "import base64\n\n"
                  f'SHA256 = "{digest}"\n\n'
                  "DICT1 = base64.b64decode(\n")
        out.writelines(f'    "{line}"\n' for line in lines)
        out.write(")\n")
    with open(JS_OUT, "w", encoding="utf-8", newline="\n") as out:
        out.write("// Cloud dictionary 1. FROZEN FOR EVER: stored files cannot be read without these\n"
                  "// exact bytes. The apps have the same ones (pycmd_teach/pack_dict.py).\n"
                  f"// SHA-256 {digest}. Made by tools/make_pack_dict.py.\n"
                  "export const DICT1_B64 =\n")
        out.write(" +\n".join(f'  "{line}"' for line in lines) + ";\n")
    print(len(zdict), digest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
