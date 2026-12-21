// Android can restart the app in the background to deliver locations, without any screen.
// Screens load late, so the recorder has to be loaded here or those locations are lost.
import './src/recording/recorder';
import 'expo-router/entry';
