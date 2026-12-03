/** Button that opens the escape map for a ticket. */
import React, { useState } from 'react';
import { Button, Frame, Inline, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Text } from '@forge/react';
import { call } from './ui';

export function MapButton({ issueKey }: { issueKey: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const show = async () => {
    setError(null);
    try { await call('graph.select', { issueKey }); setOpen(true); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <>
      <Inline><Button onClick={show}>Show the map of suspect parts</Button></Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      <ModalTransition>
        {open && (
          <Modal onClose={() => setOpen(false)} width="x-large">
            <ModalHeader><ModalTitle>Where are the suspect parts?</ModalTitle></ModalHeader>
            <ModalBody><Frame resource="graph" height="560px" /></ModalBody>
            <ModalFooter><Button appearance="subtle" onClick={() => setOpen(false)}>Close</Button></ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </>
  );
}
