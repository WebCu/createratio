import CoreNFC
import CryptoKit
import Foundation

enum NFCTagError: LocalizedError {
    case unavailable
    case unreadableTag

    var errorDescription: String? {
        switch self {
        case .unavailable:
            return "NFC reading is not available on this device."
        case .unreadableTag:
            return "Could not read a unique hardware identifier from that NFC tag."
        }
    }
}

final class NFCTagService: NSObject, NFCTagReaderSessionDelegate, @unchecked Sendable {
    private var session: NFCTagReaderSession?
    private var completion: ((Result<String, Error>) -> Void)?

    func scanTag(prompt: String, completion: @escaping (Result<String, Error>) -> Void) {
        #if targetEnvironment(simulator)
        completion(.success("sim-createratio-tag"))
        #else
        guard NFCTagReaderSession.readingAvailable else {
            completion(.failure(NFCTagError.unavailable))
            return
        }
        self.completion = completion
        let reader = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693, .iso18092], delegate: self, queue: nil)
        reader?.alertMessage = prompt
        self.session = reader
        reader?.begin()
        #endif
    }

    func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        let nfcError = error as? NFCReaderError
        if nfcError?.code == .readerSessionInvalidationErrorUserCanceled ||
            nfcError?.code == .readerSessionInvalidationErrorFirstNDEFTagRead {
            self.session = nil
            return
        }
        let callback = completion
        completion = nil
        self.session = nil
        callback?(.failure(error))
    }

    func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard let first = tags.first else {
            finish(.failure(NFCTagError.unreadableTag), session: session)
            return
        }
        session.connect(to: first) { [weak self] error in
            guard let self else { return }
            if let error {
                self.finish(.failure(error), session: session)
                return
            }
            guard let rawUID = self.extractHardwareUID(from: first), !rawUID.isEmpty else {
                self.finish(.failure(NFCTagError.unreadableTag), session: session)
                return
            }
            let digest = SHA256.hash(data: rawUID)
            let tagID = digest.map { String(format: "%02x", $0) }.joined()
            self.finish(.success(tagID), session: session)
        }
    }

    private func extractHardwareUID(from tag: NFCTag) -> Data? {
        switch tag {
        case .miFare(let miFare):
            return Data("mifare:".utf8) + miFare.identifier
        case .iso7816(let iso7816):
            return Data("iso7816:".utf8) + iso7816.identifier
        case .iso15693(let iso15693):
            return Data("iso15693:".utf8) + iso15693.identifier
        case .feliCa(let feliCa):
            return Data("felica:".utf8) + feliCa.currentIDm
        @unknown default:
            return nil
        }
    }

    private func finish(_ result: Result<String, Error>, session: NFCTagReaderSession) {
        let callback = completion
        completion = nil
        self.session = nil
        switch result {
        case .success:
            session.invalidate()
        case .failure(let error):
            session.invalidate(errorMessage: error.localizedDescription)
        }
        callback?(result)
    }
}
