//
//  CognifyWidgetBundle.swift
//  CognifyWidget
//
//  The widget extension's entry point: one widget, Today in Cognify, in
//  small and medium sizes (CognifyTodayWidget.swift).
//
//  The extension is sandboxed, as WidgetKit requires; it reads only the
//  snapshot the app writes into their shared app group container
//  (Cognify/WidgetSnapshot.swift) and never talks to the bridge.
//

import SwiftUI
import WidgetKit

@main
struct CognifyWidgetBundle: WidgetBundle {
    var body: some Widget {
        CognifyTodayWidget()
    }
}
