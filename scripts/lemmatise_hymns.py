#!/usr/bin/env python3
"""Automatic parsing of the days' hymns (delegates to lemmatise_library.py --hymns).

    ~/code/lemmatisation/venv/bin/python scripts/lemmatise_hymns.py [--redo]
"""
import sys

from lemmatise_library import main

SLUG = "hymns"

if __name__ == "__main__":
    main(["--hymns", *sys.argv[1:]])
