import React, {ReactElement} from 'react'
import RefChip, {RefChipModelContext} from './RefChip'
import {parseMentions} from './chatMentions'


/**
 * The user's own words in the new shell's chat (HostedMessage.jsx), with
 * each element mention (`[label](ref:…)`, chatMentions.js) drawn as the
 * assistant's element chip (RefChip.jsx), which selects and frames its
 * element. Everything else stays plain text: the user's words are not
 * Markdown (#2498, interface-shell.md "Follow-up G").
 *
 * @property {string} text the message
 * @property {string} [modelRoute] the model the message was sent with: in a
 *   session of several models a mention of another model's element is drawn
 *   disabled, as a reply's chip is (RefChip.jsx#RefChipModelContext,
 *   interface-shell.md "Follow-up F")
 * @return {ReactElement}
 */
export default function MentionText({text, modelRoute}) {
  return (
    <RefChipModelContext.Provider value={modelRoute}>
      {parseMentions(text).map((segment, index) => (segment.type === 'mention' ?
        <RefChip key={index} refText={segment.ref}>{segment.label}</RefChip> :
        <React.Fragment key={index}>{segment.text}</React.Fragment>
      ))}
    </RefChipModelContext.Provider>
  )
}
