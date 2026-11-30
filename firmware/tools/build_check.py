#!/usr/bin/env python3
"""Compile + link check of the sketch against the Seeed nRF52 core without the Arduino IDE.
Mirrors platform.txt for board "Seeed XIAO nRF52840 Sense" (S140 7.3.0, Release).
Usage: build_check.py <core dir> <cmsis dir> <sketch dir> <out dir>
Prints flash / RAM use and writes <out>/memo-pendant.hex
"""
import concurrent.futures as cf, os, pathlib, subprocess, sys

core, cmsis, sketch, out = map(pathlib.Path, sys.argv[1:5])
out.mkdir(parents=True, exist_ok=True)
C = core / "cores/nRF5"; N = C / "nordic"; R = C / "freertos"; V = core / "variants/Seeed_XIAO_nRF52840_Sense"
LIBS = ["Bluefruit52Lib", "PDM", "SPI", "SdFat", "Adafruit_TinyUSB_Arduino", "Adafruit_LittleFS", "InternalFileSytem", "Adafruit_nRFCrypto"]
cpu = "-mcpu=cortex-m4 -mthumb -mfloat-abi=hard -mfpu=fpv4-sp-d16".split()
defs = ["-DF_CPU=64000000", "-DARDUINO=10819", "-DARDUINO_Seeed_XIAO_nRF52840_Sense", "-DARDUINO_ARCH_NRF52",
        '-DARDUINO_BSP_VERSION="1.1.13"', "-DNRF52840_XXAA", "-DUSBCON", "-DUSE_TINYUSB", "-DUSB_VID=0x2886", "-DUSB_PID=0x8045",
        '-DUSB_MANUFACTURER="Seeed"', '-DUSB_PRODUCT="XIAO nRF52840 Sense"', "-DSOFTDEVICE_PRESENT", "-DARDUINO_NRF52_ADAFRUIT",
        "-DNRF52_SERIES", "-DDX_CC_TEE", "-DLFS_NAME_MAX=64", "-Ofast", "-DCFG_DEBUG=0"]
inc = [cmsis / "CMSIS/Core/Include", N, N / "nrfx", N / "nrfx/hal", N / "nrfx/mdk", N / "nrfx/soc", N / "nrfx/drivers/include",
       N / "nrfx/drivers/src", N / "softdevice/s140_nrf52_7.3.0_API/include", N / "softdevice/s140_nrf52_7.3.0_API/include/nrf52",
       R / "Source/include", R / "config", R / "portable/GCC/nrf52", R / "portable/CMSIS/nrf52", C / "sysview/SEGGER", C / "sysview/Config",
       core / "libraries/Adafruit_TinyUSB_Arduino/src/arduino", C, V]
for lib in LIBS:
    d = core / "libraries" / lib
    inc.append(d / "src" if (d / "src").exists() else d)
inc.append(sketch)
I = [f"-I{p}" for p in inc]
common = cpu + ["-c", "-g", "-Werror=return-type", "-ffunction-sections", "-fdata-sections", "-nostdlib", "--param", "max-inline-insns-single=500", "-u", "_printf_float"]
cflags = common + ["-std=gnu11"]
cxxflags = common + ["-std=gnu++11", "-fno-threadsafe-statics", "-fno-rtti", "-fno-exceptions"]

def sources(root):
    for p in sorted(root.rglob("*")):
        if p.suffix in (".c", ".cpp", ".S") and "examples" not in p.parts and "extras" not in p.parts and "test" not in p.parts:
            yield p

jobs = []
for p in sources(C): jobs.append(("core", p))
for p in sources(V): jobs.append(("variant", p))
for lib in LIBS:
    d = core / "libraries" / lib
    for p in sources(d / "src" if (d / "src").exists() else d): jobs.append((lib, p))
ino = sketch / "memo-pendant.ino"
sk = out / "memo-pendant.ino.cpp"
sk.write_text('#include <Arduino.h>\n#line 1 "memo-pendant.ino"\n' + ino.read_text())
jobs.append(("sketch", sk))

def compile_one(job):
    group, src = job
    obj = out / "obj" / group / (src.name + ".o")
    obj.parent.mkdir(parents=True, exist_ok=True)
    if src.suffix == ".c": cmd = ["arm-none-eabi-gcc"] + cflags
    elif src.suffix == ".S": cmd = ["arm-none-eabi-gcc"] + cpu + ["-mabi=aapcs", "-Ofast", "-g", "-c", "-x", "assembler-with-cpp"]
    else: cmd = ["arm-none-eabi-g++"] + cxxflags
    cmd += defs + I + [str(src), "-o", str(obj)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    return group, src, obj, r

objs, core_objs, failed = [], [], 0
with cf.ThreadPoolExecutor(os.cpu_count()) as ex:
    for group, src, obj, r in ex.map(compile_one, jobs):
        msg = (r.stderr or "").strip()
        if r.returncode:
            failed += 1
            print(f"FAILED {group}: {src.name}\n{msg[-3000:]}\n")
        else:
            if group == "sketch" and msg: print("sketch warnings:\n" + msg)
            (core_objs if group in ("core", "variant") else objs).append(str(obj))
if failed:
    sys.exit(f"{failed} file(s) failed")

elf = out / "memo-pendant.elf"
core_a = out / "core.a"   # like the Arduino IDE: the core goes into an archive, so only used objects are linked
core_a.unlink(missing_ok=True)
subprocess.run(["arm-none-eabi-ar", "rcs", str(core_a)] + core_objs, check=True)
link = ["arm-none-eabi-g++", "-Ofast", "-Wl,--gc-sections", f"-L{C}/linker", "-Tnrf52840_s140_v7.ld", f"-Wl,-Map,{out}/memo.map"] + cpu + \
       ["-Wl,--cref", "-Wl,--check-sections", "-Wl,--unresolved-symbols=report-all", "-Wl,--warn-common", "--specs=nano.specs", "--specs=nosys.specs",
        "-Wl,--wrap=malloc", "-Wl,--wrap=free", "-u", "_printf_float", "-o", str(elf)] + objs + ["-Wl,--start-group", "-lm", str(core_a)] + \
       [str(a) for a in (core / "libraries/Adafruit_nRFCrypto/src/cortex-m4/fpv4-sp-d16-hard").glob("*.a")] + ["-Wl,--end-group"]
r = subprocess.run(link, capture_output=True, text=True)
if r.returncode:
    sys.exit("LINK FAILED\n" + r.stderr[-4000:])
subprocess.run(["arm-none-eabi-objcopy", "-O", "ihex", str(elf), str(out / "memo-pendant.hex")], check=True)
size = subprocess.run(["arm-none-eabi-size", "-A", str(elf)], capture_output=True, text=True).stdout
sec = {l.split()[0]: int(l.split()[1]) for l in size.splitlines() if l.startswith(".") and len(l.split()) >= 2}
flash = sum(v for k, v in sec.items() if k in (".text", ".ARM.exidx", ".data", ".fs_data", ".svc_data", ".sdh_ble_observers"))
ram = sec.get(".data", 0) + sec.get(".bss", 0)
print(f"OK  flash ~{flash/1024:.0f} KB of 792 KB, RAM (data+bss) ~{ram/1024:.0f} KB, heap left ~{sec.get('.heap', 0)/1024:.0f} KB")
uf2 = core / "tools/uf2conv/uf2conv.py"
if uf2.exists():
    subprocess.run([sys.executable, str(uf2), "-f", "0xADA52840", "-c", "-o", str(out / "memo-pendant.uf2"), str(out / "memo-pendant.hex")],
                   check=True, capture_output=True)
    print(f"UF2: {out / 'memo-pendant.uf2'}")
