Pod::Spec.new do |s|
  s.name = 'ClassMemoPhotoInbox'
  s.version = '1.0.0'
  s.summary = 'Receives locally staged original photos'
  s.description = s.summary
  s.license = { :type => 'See repository LICENSE', :text => 'See the LICENSE file in the ClassMemo source distribution.' }
  s.author = 'ClassMemo'
  s.homepage = 'https://github.com/Seraph-WL/classmemo'
  s.source = { :git => s.homepage + '.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
