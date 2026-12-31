/*
 * ---metadata---
 * type: app-source
 * @description: EventKit bridge for macOS Calendar: read upcoming events, sync plan items tagged rheingold:<id> into one calendar. What a sync makes, removes and leaves is decided in decide(), which knows no EventKit; `check` prints that decision for given events and never reaches the calendar.
 * last-updated: 2026-12-23
 * last-model: claude-opus-5-6
 * last-change: every series of an id is seen, exact copies go, what a person changed stays, the window comes with the items (REL-10b)
 * usage: calendar read <days> | calendar sync <calendar title> [dry] < items.json | calendar check < items-and-found.json
 * Only events whose notes carry a "rheingold:<id>" line are ever changed or removed.
 */
import EventKit
import Foundation

let marker = "rheingold:", args = CommandLine.arguments
func format(_ pattern: String) -> DateFormatter { let made = DateFormatter(); made.dateFormat = pattern; return made }
let stamp = format("yyyy-MM-dd HH:mm"), day = format("yyyy-MM-dd")

func out(_ obj: Any) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
  FileHandle.standardOutput.write(data + Data("\n".utf8))
  exit(0)
}

func fail(_ message: String) -> Never { out(["ok": false, "error": message]) }
/// One occurrence of a managed event. `series` is the same for all occurrences of one repeating event.
struct Found: Decodable {
  let id, series, title, start, rule: String
  /// An occurrence a person changed by hand.
  let detached: Bool
}

struct Decision { var make = Set<String>(), remove: [Found] = [], left: [Found] = [] }

/// What a sync does with the events it found. An id the plan has keeps a series; more of them go only as exact copies.
/// An id the plan no longer has goes, unless its series differ. A day a person changed stays, with its series, and is told.
func decide(found: [Found], wanted: [String]) -> Decision {
  var decision = Decision(make: Set(wanted))
  var order: [String] = [], byId: [String: [Found]] = [:]
  for event in found {
    if byId[event.id] == nil { order.append(event.id) }
    byId[event.id, default: []].append(event)
  }
  let same = { (a: Found, b: Found) in a.title == b.title && a.start == b.start && a.rule == b.rule }
  for id in order {
    let changed = byId[id]!.filter(\.detached)
    var seen = Set<String>()
    let series = byId[id]!.filter { !$0.detached && seen.insert($0.series).inserted }
    if decision.make.contains(id) {
      // Days changed by hand alone are no series: the row still needs its own.
      if !series.isEmpty { decision.make.remove(id) }
      for (index, extra) in series.enumerated().dropFirst() {
        let copy = changed.isEmpty && series[..<index].contains { same($0, extra) }
        if copy { decision.remove.append(extra) } else { decision.left.append(extra) }
      }
    } else if changed.isEmpty && series.allSatisfy({ same($0, series[0]) }) {
      decision.remove += series
    } else {
      decision.left += series
    }
    decision.left += changed
  }
  return decision
}

/// What a payload asks for: the first and last day a sync looks at and writes to (servers of older sessions send none),
/// the items inside, and those outside as text.
struct Order {
  let days: ClosedRange<String>, items: [[String: Any]], outside: [String]
  var ids: [String] { items.map { $0["id"] as! String } }

  /// Fails before anything is written when an item cannot be read: none may be skipped in silence.
  init(_ body: [String: Any]?) {
    guard let all = body?["items"] as? [[String: Any]] else { fail("stdin must be {\"items\": [...]}") }
    for item in all {
      let date = item["date"] as? String ?? "", time = item["time"] as? String
      guard item["id"] is String, item["title"] is String, moment(date, time ?? "00:00") != nil,
            item["rrule"] == nil || (item["rrule"] as? [String: Any]).flatMap(recurrence) != nil
      else { fail("nothing was written, this item cannot be read: \(date) \(time ?? "") \(item["title"] ?? "")") }
    }
    let window = body?["window"] as? [String: String]
    let at = { (days: Int) in day.string(from: Calendar.current.date(byAdding: .day, value: days, to: Date())!) }
    let days = (window?["from"] ?? at(-400))...(window?["to"] ?? at(1000))
    self.days = days
    items = all.filter { days.contains($0["date"] as! String) }
    outside = all.filter { !days.contains($0["date"] as! String) }.map { "\($0["date"]!) \($0["title"]!)" }
  }
}

/// Day and time together; an hour the clock skips that night becomes the next one it shows.
func moment(_ date: String, _ time: String) -> Date? {
  let part = time.split(separator: ":").compactMap { Int($0) }
  guard part.count == 2, let start = day.date(from: date) else { return nil }
  return Calendar.current.date(bySettingHour: part[0], minute: part[1], second: 0, of: start)
}

func readBody() -> [String: Any]? {
  (try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile())) as? [String: Any]
}

if args.count == 2, args[1] == "check" {
  let body = readBody(), order = Order(body)
  guard let list = body?["found"], let data = try? JSONSerialization.data(withJSONObject: list),
        let found = try? JSONDecoder().decode([Found].self, from: data) else { fail("check needs \"found\"") }
  let decision = decide(found: found, wanted: order.ids)
  out(["ok": true, "make": decision.make.sorted(), "remove": decision.remove.map(\.series), "left": decision.left.map(\.series), "outside": order.outside])
}

let store = EKEventStore()

func requestAccess() -> Bool {
  var granted = false, done = DispatchSemaphore(value: 0)
  store.requestFullAccessToEvents { ok, _ in granted = ok; done.signal() }
  done.wait()
  return granted
}

func tag(_ event: EKEvent) -> String? {
  event.notes?.split(separator: "\n").first { $0.hasPrefix(marker) }.map { $0.dropFirst(marker.count).trimmingCharacters(in: .whitespaces) }
}

func readEvents(days: Int) -> Never {
  let start = Calendar.current.startOfDay(for: Date()), end = Calendar.current.date(byAdding: .day, value: days, to: start)!
  let events = store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: nil))
    .sorted { $0.startDate < $1.startDate }
  out(["ok": true, "events": events.map { event in [
    "title": event.title ?? "", "start": stamp.string(from: event.startDate), "end": stamp.string(from: event.endDate),
    "allDay": event.isAllDay, "calendar": event.calendar.title, "location": event.location ?? "", "fromPlan": tag(event) != nil
  ] }])
}

func recurrence(_ spec: [String: Any]) -> EKRecurrenceRule? {
  let end = (spec["until"] as? String).flatMap(day.date).map { EKRecurrenceEnd(end: $0.addingTimeInterval(86_399)) }
  let days = (spec["days"] as? [Int])?.compactMap { EKWeekday(rawValue: $0) }.map { EKRecurrenceDayOfWeek($0) }
  let monthDays = (spec["monthDays"] as? [Int])?.map { NSNumber(value: $0) }
  let kinds: [String: EKRecurrenceFrequency] = ["daily": .daily, "weekly": .weekly, "monthly": .monthly]
  guard let kind = (spec["freq"] as? String).flatMap({ kinds[$0] }) else { return nil }
  return EKRecurrenceRule(recurrenceWith: kind, interval: 1, daysOfTheWeek: days, daysOfTheMonth: monthDays, monthsOfTheYear: nil,
                          weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: end)
}

func create(_ item: [String: Any], in calendar: EKCalendar) throws {
  let id = item["id"] as! String, date = item["date"] as! String, start = day.date(from: date)! // read by Order
  let event = EKEvent(eventStore: store)
  event.calendar = calendar
  event.title = item["title"] as? String
  event.notes = "\(marker)\(id)\n\(item["notes"] as? String ?? "")"
  let at = (item["time"] as? String).flatMap { moment(date, $0) }
  event.isAllDay = at == nil
  event.startDate = at ?? start
  event.endDate = at?.addingTimeInterval(Double(item["durationMin"] as? Int ?? 30) * 60) ?? start
  if let minutes = item["alarmMin"] as? Int { event.addAlarm(EKAlarm(relativeOffset: Double(-minutes) * 60)) }
  if let spec = item["rrule"] as? [String: Any], let rule = recurrence(spec) { event.addRecurrenceRule(rule) }
  try store.save(event, span: .futureEvents, commit: false)
}

func sync(calendarTitle: String) -> Never {
  guard let calendar = store.calendars(for: .event).first(where: { $0.title == calendarTitle && $0.allowsContentModifications })
  else { fail("no writable calendar named \(calendarTitle)") }
  let order = Order(readBody()), from = day.date(from: order.days.lowerBound)!
  let to = Calendar.current.date(byAdding: .day, value: 1, to: day.date(from: order.days.upperBound)!)!
  var first: [String: EKEvent] = [:], found: [Found] = []
  func look(_ start: Date, _ end: Date, _ keep: (EKEvent, String) -> Bool) {
    for event in store.events(matching: store.predicateForEvents(withStart: start, end: end, calendars: [calendar])) {
      guard let id = tag(event), keep(event, id) else { continue }
      let series: String = event.eventIdentifier ?? event.calendarItemIdentifier
      if !event.isDetached, first[series] == nil { first[series] = store.event(withIdentifier: series) ?? event }
      let head = event.isDetached ? event : first[series]!
      // The rule as EventKit writes it, without the address before it.
      let rule = (head.recurrenceRules ?? []).map { $0.description.components(separatedBy: "RRULE ").last! }.joined(separator: ";")
      found.append(Found(id: id, series: series, title: head.title ?? "", start: "\(stamp.string(from: head.startDate)) \(head.isAllDay)",
                         rule: rule, detached: event.isDetached))
    }
  }
  look(from, to) { event, _ in order.days.contains(day.string(from: event.startDate)) }
  // A series that began before the window: days changed by hand back there protect it too.
  let known = Set(found.map(\.id))
  if let oldest = first.values.compactMap(\.startDate).min(), oldest < from { look(oldest, from) { $0.isDetached && known.contains($1) } }
  let decision = decide(found: found, wanted: order.ids)
  let told = { (events: [Found]) in events.map { "\($0.start.prefix(10)) \($0.title)" } }
  let answer = ["ok": true, "calendar": calendarTitle, "removedTitles": told(decision.remove), "left": told(decision.left),
                "outside": order.outside] as [String: Any]
  if args.count == 4, args[3] == "dry" { out(answer.merging(["dry": true, "make": decision.make.sorted()]) { $1 }) }
  var missing = decision.make
  do {
    for event in decision.remove { try store.remove(first[event.series]!, span: .futureEvents, commit: false) }
    for item in order.items where missing.remove(item["id"] as! String) != nil { try create(item, in: calendar) }
    try store.commit()
  } catch {
    store.reset()
    fail("sync failed: \(error.localizedDescription)")
  }
  let counts = ["created": decision.make.count, "removed": decision.remove.count, "kept": Set(order.ids).count - decision.make.count]
  out(answer.merging(counts) { $1 })
}

guard args.count >= 2 else { fail("usage: calendar read <days> | calendar sync <calendar title> | calendar check") }
guard requestAccess() else { fail("calendar access denied: allow it in System Settings > Privacy & Security > Calendars") }
if args[1] == "read" { readEvents(days: Int(args.count > 2 ? args[2] : "3") ?? 3) }
if args[1] == "sync", args.count > 2 { sync(calendarTitle: args[2]) }
fail("unknown command")
