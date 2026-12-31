import AppKit
import ImageIO
import UniformTypeIdentifiers

// Reads the current song, its cover and the position in it from Music for the Now playing panel.
// It sends Music only "get" events, addressed to the process already running, so it cannot change
// playback and cannot open Music. It is an app of its own because macOS gives the Music permission
// to an app, and it talks only to the panel, over the local socket named by its one argument.
//
// The panel sends a line: "read", or "ask", which alone lets macOS show its permission question.
// Each answer is one line of JSON. While a song is open it also looks every two seconds and says
// so when the position is not where it should be (a seek) or the song is another one.
// It ends when the panel's side of the socket closes.

func code(_ text: String) -> FourCharCode {
  text.utf8.reduce(0) { $0 << 8 + FourCharCode($1) }
}

func object(_ want: String, _ form: String, _ data: NSAppleEventDescriptor, of parent: NSAppleEventDescriptor?)
  -> NSAppleEventDescriptor
{
  let record = NSAppleEventDescriptor.record()
  record.setDescriptor(NSAppleEventDescriptor(typeCode: code(want)), forKeyword: code("want"))
  record.setDescriptor(NSAppleEventDescriptor(enumCode: code(form)), forKeyword: code("form"))
  record.setDescriptor(data, forKeyword: code("seld"))
  record.setDescriptor(parent ?? NSAppleEventDescriptor.null(), forKeyword: code("from"))
  return record.coerce(toDescriptorType: code("obj ")) ?? record
}

func property(_ name: String, of parent: NSAppleEventDescriptor? = nil) -> NSAppleEventDescriptor {
  object("prop", "prop", NSAppleEventDescriptor(typeCode: code(name)), of: parent)
}

struct Music {
  let target: NSAppleEventDescriptor

  func get(_ what: NSAppleEventDescriptor) -> NSAppleEventDescriptor? {
    let event = NSAppleEventDescriptor.appleEvent(
      withEventClass: code("core"), eventID: code("getd"), targetDescriptor: target,
      returnID: AEReturnID(kAutoGenerateReturnID), transactionID: AETransactionID(kAnyTransactionID))
    event.setParam(what, forKeyword: code("----"))
    let quiet = NSAppleEventDescriptor.SendOptions(rawValue: UInt(kAEDoNotPromptForUserConsent))
    let reply = try? event.sendEvent(options: [.waitForReply, .neverInteract, quiet], timeout: 8)
    if let error = reply?.paramDescriptor(forKeyword: code("errn")), error.int32Value != 0 { return nil }
    return reply?.paramDescriptor(forKeyword: code("----"))
  }

  func text(_ what: NSAppleEventDescriptor) -> String? { get(what)?.stringValue }
}

/// The picture made small enough to keep with the song, or nil when the bytes are not a picture.
func small(_ data: Data) -> String? {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil),
    let image = CGImageSourceCreateThumbnailAtIndex(
      source, 0,
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 192,
      ] as CFDictionary)
  else { return nil }
  let out = NSMutableData()
  guard let to = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil)
  else { return nil }
  CGImageDestinationAddImage(to, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
  return CGImageDestinationFinalize(to) ? (out as Data).base64EncodedString() : nil
}

final class Reader {
  let say: ([String: Any]) -> Void
  var music: Music?
  var song: String?
  var playing = false
  var position = 0.0
  var at = Date()

  init(say: @escaping ([String: Any]) -> Void) { self.say = say }

  func read(ask: Bool) {
    music = nil
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first
    else { return say(["kind": "read", "access": "closed"]) }
    let target = NSAppleEventDescriptor(processIdentifier: app.processIdentifier)
    let status = AEDeterminePermissionToAutomateTarget(target.aeDesc, code("core"), code("getd"), ask)
    switch Int(status) {
    case Int(noErr): break
    case errAEEventWouldRequireUserConsent: return say(["kind": "read", "access": "ask"])
    case errAEEventNotPermitted: return say(["kind": "read", "access": "denied"])
    case procNotFound: return say(["kind": "read", "access": "closed"])
    default: return say(["kind": "read", "access": "error", "code": Int(status)])
    }

    let music = Music(target: target)
    self.music = music
    var out: [String: Any] = ["kind": "read", "access": "granted", "pid": Int(app.processIdentifier)]
    let track = property("pTrk")
    song = music.text(property("pPIS", of: track))
    if let name = music.text(property("pnam", of: track)) {
      out["name"] = name
      out["artist"] = music.text(property("pArt", of: track))
      out["album"] = music.text(property("pAlb", of: track))
      if let seconds = music.get(property("pDur", of: track))?.doubleValue { out["totalMs"] = seconds * 1000 }
      let picture = object("cArt", "indx", NSAppleEventDescriptor(int32: 1), of: track)
      if let data = music.get(property("pRaw", of: picture))?.data { out["cover"] = small(data) }
    }
    out["state"] = state(music)
    out.merge(place(music)) { $1 }
    // The song may have changed while it was read: then these parts are not one song's.
    if music.text(property("pPIS", of: track)) != song { return say(["kind": "changed"]) }
    say(out)
  }

  func state(_ music: Music) -> String? {
    let state: String?
    switch music.get(property("pPlS"))?.enumCodeValue {
    case code("kPSP"), code("kPSF"), code("kPSR"): state = "Playing"
    case code("kPSp"): state = "Paused"
    case code("kPSS"): state = "Stopped"
    default: state = nil
    }
    playing = state == "Playing"
    return state
  }

  /// Where the song is, and when that was read; nothing when Music gives no position.
  func place(_ music: Music) -> [String: Any] {
    guard let answer = music.get(property("pPos")), answer.descriptorType != code("type") else { return [:] }
    position = answer.doubleValue
    at = Date()
    return ["positionMs": position * 1000, "at": at.timeIntervalSince1970 * 1000]
  }

  func look() {
    guard let music else { return }
    let (was, then, ran) = (position, at, playing)
    let state = state(music)
    let place = place(music)
    guard let state, !place.isEmpty else { return }
    if music.text(property("pPIS", of: property("pTrk"))) != song { return say(["kind": "changed"]) }
    let expected = was + (ran ? at.timeIntervalSince(then) : 0)
    if ran != playing || abs(position - expected) > 1 {
      say(["kind": "position", "state": state].merging(place) { $1 })
    }
  }
}

func connect(_ path: String) -> Int32? {
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let room = MemoryLayout.size(ofValue: address.sun_path)
  guard path.utf8.count < room else { return nil }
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
let panel = FileHandle(fileDescriptor: socket)
let work = DispatchQueue(label: "music")
let reader = Reader { line in
  guard var data = try? JSONSerialization.data(withJSONObject: line) else { return }
  data.append(0x0A)
  try? panel.write(contentsOf: data)
}
let timer = DispatchSource.makeTimerSource(queue: work)
timer.schedule(deadline: .now() + 2, repeating: 2, leeway: .milliseconds(200))
timer.setEventHandler { reader.look() }
timer.resume()
Thread.detachNewThread {
  while let command = readLine(from: socket) {
    if command == "read" { work.async { reader.read(ask: false) } }
    if command == "ask" { work.async { reader.read(ask: true) } }
  }
  exit(0)
}

func readLine(from socket: Int32) -> String? {
  var line: [UInt8] = []
  var byte: UInt8 = 0
  while Darwin.read(socket, &byte, 1) == 1 {
    if byte == 0x0A { return String(decoding: line, as: UTF8.self) }
    line.append(byte)
  }
  return nil
}

NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
