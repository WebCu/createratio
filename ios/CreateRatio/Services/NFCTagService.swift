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
            return "Could not read an identifier from that NFC tag."
        }
    }
}

final class NFCTagService: NSObject, NFCNDEFReaderSessionDelegate, @unchecked Sendable {
    private var session: NFCNDEFReaderSession?
    private var completion: ((Result<String, Error>) -> Void)?

    func scanTag(prompt: String, completion: @escaping (Result<String, Error>) -> Void) {
        #if targetEnvironment(simulator)
        completion(.success("sim-createratio-tag"))
        #else
        guard NFCNDEFReaderSession.readingAvailable else {
            completion(.failure(NFCTagError.unavailable))
            return
        }
        self.completion = completion
        let reader = NFCNDEFReaderSession(delegate: self, queue: nil, invalidateAfterFirstRead: true)
        reader.alertMessage = prompt
        self.session = reader
        reader.begin()
        #endif
    }

    func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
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

    func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
        var bytes = Data()
        for message in messages {
            for record in message.records {
                bytes.append(record.identifier)
                bytes.append(record.type)
                bytes.append(record.payload)
            }
        }
        let callback = completion
        completion = nil
        self.session = nil
        guard !bytes.isEmpty else {
            callback?(.failure(NFCTagError.unreadableTag))
            return
        }
        let digest = SHA256.hash(data: bytes)
        let tagID = digest.map { String(format: "%02x", $0) }.joined()
        callback?(.success(tagID))
    }
}
