import React from "react";
import { Text, View } from "react-native";
import type { StyleProp, TextStyle, ViewStyle } from "react-native";
import * as PluginUi from "@getpaseo/plugin/client/ui";

interface HostMarkdownProps {
  source: string;
  fallback: string;
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
}

/**
 * Delegates LaTeX math blocks and math-containing paragraphs to Paseo's host
 * `<Markdown>` component, which bundles KaTeX on web and native math rendering
 * on iOS/Android. Falls back to plain selectable text when `<Markdown>` is
 * unavailable (e.g., offline showcase or minimal test harness).
 */
export function HostMarkdown({ source, fallback, style, containerStyle }: HostMarkdownProps) {
  const MarkdownComponent = (
    PluginUi as { Markdown?: React.ComponentType<{ children: string }> }
  ).Markdown;

  if (typeof MarkdownComponent === "function") {
    return (
      <View style={containerStyle}>
        <MarkdownComponent>{source}</MarkdownComponent>
      </View>
    );
  }

  return (
    <Text selectable style={style}>
      {fallback}
    </Text>
  );
}
