#!/bin/bash
cd "$(dirname "$0")/backend" || exit 1
../.venv/bin/python -m pesalens.configure_model
