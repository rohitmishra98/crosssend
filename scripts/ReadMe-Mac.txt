CrossSend for Mac (Apple silicon)

1. Drag CrossSend to Applications.
2. First launch: this build is not notarized yet, so macOS may say it
   "could not verify CrossSend is free of malware". That is Gatekeeper
   blocking an un-notarized build. To open it:
   - Try opening CrossSend once, then open System Settings -> Privacy &
     Security, scroll to Security, and click "Open Anyway" for CrossSend, OR
   - In Terminal run:
       xattr -dr com.apple.quarantine /Applications/CrossSend.app
3. CrossSend opens http://127.0.0.1:47832 in your browser and shows a QR code.
   Scan it from a phone on the same Wi-Fi, or type the shown link.
