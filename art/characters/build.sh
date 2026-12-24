#!/bin/sh
# Rebuilds an explorer's GLB:  BLENDER=/path/to/blender sh art/characters/build.sh [knight] [--draft]
# Needs Blender 5.2 LTS. --draft skips the texture bake.
here=$(cd "$(dirname "$0")" && pwd)
exec "${BLENDER:-blender}" -b --factory-startup --python-exit-code 1 -P "$here/build.py" -- "${@:-knight}"
