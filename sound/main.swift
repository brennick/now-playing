import AppKit
import CoreAudio
import Foundation

// Turns what Music is playing into three levels (bass, middle, treble) for the Now playing panel.
// It opens one private, unmuted Core Audio tap on Music's own audio process and nothing else: no
// microphone, no other app, no file, no network. Samples are measured in memory and dropped. Its
// one argument names the panel's local socket, and 20 times a second it writes one line of JSON.
// It ends, releasing the tap, when the socket closes, when the panel stops saying "keep" for two
// seconds, or when Music closes.

func connect(_ path: String) -> Int32? {
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  guard path.utf8.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path.utf8) }
  let socket = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
  let size = socklen_t(MemoryLayout<sockaddr_un>.size)
  let done = withUnsafePointer(to: &address) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(socket, $0, size) }
  }
  return done == 0 ? socket : nil
}

signal(SIGPIPE, SIG_IGN)
guard let path = CommandLine.arguments.dropFirst().first, let socket = connect(path) else { exit(2) }

/// Everything below runs on this one queue, the tap's samples included.
let work = DispatchQueue(label: "sound", qos: .userInteractive)

func say(_ line: [String: Any]) {
  guard var data = try? JSONSerialization.data(withJSONObject: line) else { return }
  data.append(0x0A)
  data.withUnsafeBytes { bytes in
    if write(socket, bytes.baseAddress, bytes.count) != bytes.count { end(0) }
  }
}

var tap = AudioObjectID(kAudioObjectUnknown)
var device = AudioObjectID(kAudioObjectUnknown)
var proc: AudioDeviceIOProcID?

func release() {
  if let proc {
    AudioDeviceStop(device, proc)
    AudioDeviceDestroyIOProcID(device, proc)
  }
  if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device) }
  if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
  proc = nil
  device = AudioObjectID(kAudioObjectUnknown)
  tap = AudioObjectID(kAudioObjectUnknown)
}

func end(_ code: Int32) -> Never {
  release()
  exit(code)
}

func fail(_ step: String, _ status: OSStatus) -> Never {
  say(["kind": "failed", "step": step, "code": Int(status)])
  end(1)
}

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(
    mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

/// One-pole low-pass, enough to tell three broad bands apart.
struct Low {
  var a: Float = 0
  var y: Float = 0
  init(_ hz: Float = 0, rate: Float = 48_000) { a = 1 - exp(-2 * .pi * hz / rate) }
  mutating func pass(_ x: Float) -> Float {
    y += a * (x - y)
    return y
  }
}

/// A band's loudness measured against its own recent peak, so quiet and loud songs both move.
struct Band {
  var square: Float = 0
  var peak: Float = -36
  var shown: Float = 0
  mutating func take(_ frames: Int) -> Float {
    let db = 10 * log10(square / Float(max(frames, 1)) + 1e-12)
    square = 0
    peak = max(db, max(-48, peak - 0.15))  // falls 3 dB a second
    let level = min(1, max(0, (db - (peak - 24)) / 24))
    shown = level > shown ? level : shown * 0.7 + level * 0.3
    return shown
  }
}

var low = Low()
var high = Low()
var bass = Band()
var middle = Band()
var treble = Band()
var frames = 0
var loudest: Float = 0
var lastSamples = 0.0

func measure(_ input: UnsafePointer<AudioBufferList>) {
  let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
  guard let first = buffers.first, let data = first.mData else { return }
  let channels = Int(first.mNumberChannels)
  let count = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * max(channels, 1))
  let samples = data.assumingMemoryBound(to: Float.self)
  for i in 0..<count {
    var x: Float = 0
    for c in 0..<channels { x += samples[i * channels + c] }
    x /= Float(max(channels, 1))
    loudest = max(loudest, abs(x))
    let b = low.pass(x)
    let below = high.pass(x)
    bass.square += b * b
    middle.square += (below - b) * (below - b)
    treble.square += (x - below) * (x - below)
  }
  frames += count
  lastSamples = Date().timeIntervalSince1970 * 1000
}

func start() {
  guard let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first
  else { fail("music", 0) }
  var pid = music.processIdentifier
  var process = AudioObjectID(kAudioObjectUnknown)
  var size = UInt32(MemoryLayout<AudioObjectID>.size)
  var find = address(kAudioHardwarePropertyTranslatePIDToProcessObject)
  var status = AudioObjectGetPropertyData(
    AudioObjectID(kAudioObjectSystemObject), &find, UInt32(MemoryLayout<pid_t>.size), &pid, &size, &process)
  guard status == noErr, process != kAudioObjectUnknown else { fail("process", status) }

  let description = CATapDescription(stereoMixdownOfProcesses: [process])
  description.name = "Now playing sound"
  description.isPrivate = true
  description.muteBehavior = .unmuted
  status = AudioHardwareCreateProcessTap(description, &tap)
  guard status == noErr else { fail("tap", status) }

  var format = AudioStreamBasicDescription()
  var formatAddress = address(kAudioTapPropertyFormat)
  size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
  status = AudioObjectGetPropertyData(tap, &formatAddress, 0, nil, &size, &format)
  guard status == noErr, format.mFormatID == kAudioFormatLinearPCM,
    format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32
  else { fail("format", status) }
  let rate = Float(format.mSampleRate)
  low = Low(250, rate: rate)
  high = Low(4_000, rate: rate)

  // A private device that holds only the tap: no real device is in it, so no microphone can be.
  let holder: [String: Any] = [
    kAudioAggregateDeviceNameKey: "Now playing sound",
    kAudioAggregateDeviceUIDKey: UUID().uuidString,
    kAudioAggregateDeviceIsPrivateKey: true,
    kAudioAggregateDeviceTapAutoStartKey: true,
    kAudioAggregateDeviceTapListKey: [
      [kAudioSubTapUIDKey: description.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]
    ],
  ]
  status = AudioHardwareCreateAggregateDevice(holder as CFDictionary, &device)
  guard status == noErr else { fail("device", status) }
  status = AudioDeviceCreateIOProcIDWithBlock(&proc, device, work) { _, input, _, _, _ in measure(input) }
  guard status == noErr, let proc else { fail("reader", status) }
  status = AudioDeviceStart(device, proc)
  guard status == noErr else { fail("start", status) }
}

var kept = Date()
var cpuMs: Int {
  var use = rusage()
  getrusage(RUSAGE_SELF, &use)
  let seconds = Double(use.ru_utime.tv_sec + use.ru_stime.tv_sec)
  return Int(seconds * 1000 + Double(use.ru_utime.tv_usec + use.ru_stime.tv_usec) / 1000)
}

let timer = DispatchSource.makeTimerSource(queue: work)
timer.schedule(deadline: .now() + 0.05, repeating: 0.05, leeway: .milliseconds(5))
timer.setEventHandler {
  if Date().timeIntervalSince(kept) > 2 { end(0) }
  if NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").isEmpty { end(0) }
  let count = frames
  frames = 0
  // `heard` is false for exact silence, which is also all macOS gives an app it has not allowed.
  var line: [String: Any] = ["kind": "levels", "heard": loudest > 0, "cpuMs": cpuMs]
  if count > 0 {
    line["bass"] = Double(bass.take(count))
    line["middle"] = Double(middle.take(count))
    line["treble"] = Double(treble.take(count))
    line["at"] = lastSamples
  }
  loudest = 0
  say(line)
}

Thread.detachNewThread {
  var line: [UInt8] = []
  var byte: UInt8 = 0
  while read(socket, &byte, 1) == 1 {
    if byte != 0x0A {
      line.append(byte)
      continue
    }
    if String(decoding: line, as: UTF8.self) == "keep" { work.async { kept = Date() } }
    line = []
  }
  work.async { end(0) }
}

work.async {
  start()
  kept = Date()
  timer.resume()
}

NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
