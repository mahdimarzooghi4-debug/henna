#!/usr/bin/env python3
"""CI generated Android project only: trust one disposable CA for fixture IP.
Never write app.json, production manifest or shipped config.
"""
import os
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
root=Path(__file__).resolve().parent.parent/"apps/mobile-seller/android/app/src/main"
assert os.getenv("CI")=="true" or os.getenv("CI")=="1"
assert root.is_dir()
raw=root/"res/raw";xml=root/"res/xml"
raw.mkdir(parents=True,exist_ok=True);xml.mkdir(parents=True,exist_ok=True)
shutil.copyfile(sys.argv[1],raw/"hana_ci_fixture_ca.crt")
(xml/"hana_ci_network_security.xml").write_text("""<?xml version="1.0" encoding="utf-8"?>
<network-security-config><base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system"/></trust-anchors></base-config><domain-config cleartextTrafficPermitted="false"><domain includeSubdomains="false">10.0.2.2</domain><trust-anchors><certificates src="@raw/hana_ci_fixture_ca"/></trust-anchors></domain-config></network-security-config>
""")
manifest=root/"AndroidManifest.xml"
ns="http://schemas.android.com/apk/res/android"
ET.register_namespace("android",ns)
tree=ET.parse(manifest)
app=tree.getroot().find("application");assert app is not None
app.set("{"+ns+"}networkSecurityConfig","@xml/hana_ci_network_security")
app.set("{"+ns+"}usesCleartextTraffic","false")
tree.write(manifest,encoding="utf-8",xml_declaration=True)
