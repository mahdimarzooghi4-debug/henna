"""Reuse preview smoke Android helpers without running its main."""
import runpy
from pathlib import Path
_helpers=runpy.run_path(str(Path(__file__).with_name("mobile-seller-android-smoke.py")),run_name="seller_android_helpers")
execute=_helpers["execute"]
package_name=_helpers["package_name"]
wait_screen=_helpers["wait_screen"]
tap_text=_helpers["tap_text"]
tap_phone_input=_helpers["tap_phone_input"]
hierarchy=_helpers["hierarchy"]
