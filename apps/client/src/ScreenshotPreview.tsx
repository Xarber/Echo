// SPDX-License-Identifier: AGPL-3.0-only
import { newEntry } from "@echo/core";
import { useState } from "react";
import { View } from "react-native";
import { EntryCard } from "./entries";
import { Button, Card, Label, Section } from "./ui";

const capturedAt = "2026-11-06T12:00:00.000Z";
const sampleEntries = [
  newEntry(
    "I took the longer route home and finally noticed the mural by the station. Worth leaving a little room for detours.",
    {
      id: "sample-evening-walk",
      createdAt: capturedAt,
      updatedAt: capturedAt,
      title: "The long way home",
      tags: ["walk", "small-moments"],
      favorite: true,
    },
  ),
  newEntry(
    "Try keeping a page of questions for the weekend. Pick one to follow without worrying about finding an answer.",
    {
      id: "sample-weekend-questions",
      createdAt: capturedAt,
      updatedAt: capturedAt,
      title: "A question for Saturday",
      tags: ["weekend", "ideas"],
      excludeAI: true,
    },
  ),
];

export function ScreenshotPreview() {
  const [visible, setVisible] = useState(false);
  return (
    <Section title="Screenshots">
      <Button icon="camera" onPress={() => setVisible((value) => !value)}>
        {visible ? "Close sample preview" : "Render Screenshots"}
      </Button>
      {visible && (
        <Card>
          <Label bold>Journal sample data</Label>
          <Label muted>
            Capture this preview with your device’s screenshot controls.
          </Label>
          <View
            testID="echo-journal-sample"
            style={{ gap: 12, alignItems: "stretch" }}
          >
            {sampleEntries.map((entry) => (
              <EntryCard key={entry.id} entry={entry} />
            ))}
          </View>
        </Card>
      )}
    </Section>
  );
}
