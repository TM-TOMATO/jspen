"""
Desktop shell recovery test (PyQt6 + QtWebEngine, headless/offscreen).

A run that ended without saving leaves a recovery copy. The next start asks
once whether to bring it back: "yes" opens it as an unsaved document without
a file, "no" removes it. A window that does not own the copy (the self-test,
a second running app) neither asks nor touches it.

    python tests/desktop_recovery.py
"""

import json
import os
import shutil
import sys
import tempfile

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox --disable-gpu")
os.environ.setdefault("QTWEBENGINE_DISABLE_SANDBOX", "1")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

DATA = tempfile.mkdtemp(prefix="jspen-data-")
os.environ["JSPEN_DATA_DIR"] = DATA

from PyQt6.QtCore import QLockFile, QTimer  # noqa: E402
from PyQt6.QtWidgets import QApplication, QFileDialog, QMessageBox  # noqa: E402

import main as shell  # noqa: E402

RECOVERY = os.path.join(DATA, "recovery.jspen")
OPENED = os.path.join(DATA, "opened.jspen")
questions, answers, save_dialogs = [], [QMessageBox.StandardButton.Yes, QMessageBox.StandardButton.No], []
QMessageBox.question = staticmethod(lambda *a, **k: (questions.append(str(a[1])), answers.pop(0))[1])
QMessageBox.critical = staticmethod(lambda *a, **k: questions.append("critical: " + str(a[1])))
QFileDialog.getSaveFileName = staticmethod(lambda *a, **k: (save_dialogs.append(a[2] if len(a) > 2 else ""), ("", ""))[1])


def main():
    app = QApplication(["jspen-recovery"])
    with open(os.path.join(ROOT, "templates", "hero.jspen"), encoding="utf-8") as f:
        left_behind = json.load(f)
    left_behind["name"] = "recovered-doc"
    with open(RECOVERY, "w", encoding="utf-8") as f:
        json.dump(left_behind, f)
    shutil.copy(os.path.join(ROOT, "templates", "navbar.jspen"), OPENED)

    # Started with a file to open: the recovered work still comes first.
    win = shell.MainWindow(OPENED)
    win.show()
    results = {}
    steps = [
        ("state", "JSON.stringify({name: jspenApp.doc.name, dirty: jspenApp.isDirty()})"),
        # Ctrl+S: the recovered document has no file yet, so it asks for one.
        ("save", "jspenApp.saveProject(); 'ok'"),
        ("pause", "'ok'"),
    ]
    state = {"i": 0, "busy": False, "loaded": False}

    def tick():
        if not state["loaded"] or state["busy"]:
            return
        if state["i"] >= len(steps):
            win._close_confirmed = True
            app.quit()
            return
        key, code = steps[state["i"]]
        state["busy"] = True

        def done(result, key=key):
            results[key] = result
            state["i"] += 1
            state["busy"] = False

        win.browser.page().runJavaScript(code, done)

    win.browser.loadFinished.connect(lambda ok: QTimer.singleShot(1500, lambda: state.update(loaded=ok)))
    timer = QTimer()
    timer.timeout.connect(tick)
    timer.start(400)
    QTimer.singleShot(60000, app.quit)
    app.exec()

    failures = []

    def check(cond, msg):
        if not cond:
            failures.append(msg)

    doc = json.loads(results.get("state") or "{}")
    check(len(questions) == 1 and "복구" in questions[0], f"recovery was not offered exactly once: {questions}")
    check(doc.get("name") == "recovered-doc", f"recovered document not opened: {doc}")
    check(doc.get("dirty") is True, f"recovered document counts as saved: {doc}")
    check(win.current_file is None and len(save_dialogs) == 1, f"Ctrl+S did not ask for a file: {win.current_file}, {save_dialogs}")
    check(os.path.isfile(RECOVERY), "the copy was removed although the work is still unsaved")

    # The owner of the copy asks; "no" removes it.
    check(win.offer_recovery() is False and len(questions) == 2, f"second offer: {questions}")
    check(not os.path.exists(RECOVERY), "declined recovery copy was kept")

    # A window that does not own the copy (the lock) leaves it alone.
    with open(RECOVERY, "w", encoding="utf-8") as f:
        json.dump(left_behind, f)
    check(QLockFile(os.path.join(DATA, "recovery.lock")).tryLock(0) is False, "the recovery copy can have two owners")
    lock, win._recovery_lock = win._recovery_lock, None
    check(win.offer_recovery() is False and len(questions) == 2, "a window without the lock offered the copy")
    win.save_recovery("")
    check(os.path.isfile(RECOVERY), "a window without the lock removed the copy")
    win._recovery_lock = lock

    print(json.dumps({"results": results, "questions": questions}, ensure_ascii=False, indent=2))
    if failures:
        print("FAILED:\n  " + "\n  ".join(failures))
        sys.exit(1)
    print("desktop recovery test passed")


if __name__ == "__main__":
    main()
